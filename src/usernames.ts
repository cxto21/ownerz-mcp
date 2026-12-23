import { fromBase64, randomToken, sha512Hex, toBase64 } from "./crypto";
import { normalizeStarknetAddressOrNull } from "./payments";
import { pageShell, qrSvg } from "./payment-links";
import { FAVICON_VERSION } from "./site-meta";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { authNetwork } from "./network";

/**
 * Private username credential (not strict soulbound, not delivered
 * shielded through STRK20).
 *
 * Why not STRK20: the privacy pool moves fungible ERC-20 notes. A note
 * has token + amount + recipient, no unique identity metadata, and the
 * holder can privately transfer it or withdraw it to another address.
 * Anything delivered through the pool is therefore a private BEARER
 * pass, never a soulbound credential. Custom username tokens would
 * also need pool token/screening support that does not exist for an
 * Ownerz identity token today.
 *
 * What this is instead: a unique @username registry where ownership is
 * an ECDSA P-256 keypair generated in the claimant's browser/agent.
 * Only the public key is stored; the private key never reaches
 * Ownerz. Proof of ownership = signing a server challenge. The public
 * profile exposes no wallet address unless the owner optionally sets
 * a payout address (signed update). Honest limits: whoever holds the
 * private key controls the name (bearer credential, transferable by
 * sharing the key, lost key = lost name); Ownerz server-side knows
 * which account paid the registration credits, so this is not
 * unlinkable from Ownerz itself, only wallet-unlinked in public.
 * Paying the registration with credits topped up privately via
 * STRK20 keeps the funding payer hidden on-chain.
 *
 * Optional ML-DSA-44 dual credential: registration may also store an
 * ML-DSA-44 public key (base64 SPKI, migration 0022). When present,
 * ownership proofs require BOTH signatures over the same challenge
 * message -- ECDSA alone is rejected, and verification fails closed
 * if the runtime cannot verify ML-DSA-44. Legacy rows without a PQC
 * key keep working ECDSA-only. This makes the username credential
 * layer post-quantum-ready; it is not full PQC (funding rails and
 * Starknet accounts remain classical). Losing either private key of
 * a dual credential loses the name.
 */

export const USERNAME_NOTE =
  "Private bearer username credential: ownership is an ECDSA keypair generated on your device, optionally paired with an ML-DSA-44 post-quantum keypair (dual credential: both signatures are then required to prove ownership); only the public keys are stored and no wallet is shown publicly. It is NOT strict soulbound and NOT delivered through the STRK20 pool: pool notes are fungible ERC-20 amounts that can be privately transferred or withdrawn elsewhere, so a shielded token can never be soulbound. Whoever holds the private key(s) controls the name; losing one loses the name. Ownerz knows which account paid the registration credits; funding those credits via private STRK20 top-up hides the payer on-chain.";

/** ML-DSA-44 fixed sizes: 1312-byte public key in a 1334-byte SPKI DER. */
export const ML_DSA_44_SPKI_BYTES = 1334;
export const ML_DSA_44_SIGNATURE_BYTES = 2420;
// Canonical DER header of an ML-DSA-44 SPKI (OID 2.16.840.1.101.3.4.3.17),
// used to sanity-check the key when the runtime cannot import ML-DSA-44.
const ML_DSA_44_SPKI_HEADER = [
  0x30, 0x82, 0x05, 0x32, 0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48,
  0x01, 0x65, 0x03, 0x04, 0x03, 0x11, 0x03, 0x82, 0x05, 0x21, 0x00,
];

const RESERVED = new Set(["ownerz","admin","support","root","system","api","app","mcp","naiam","vanguardiart","strk20","starknet","proton","official","help","security","billing","payments","wallet","channel","channels","pay","claim","badges","unlock","username","usernames","u"]);
const now = () => Math.floor(Date.now() / 1000);
const id = (p: string) => `${p}_${crypto.randomUUID().replaceAll("-", "")}`;

export function normalizeUsername(raw: unknown): string {
  // Bound before any string work: a valid name is at most 25 chars with
  // the optional "@", so anything far longer can never normalize.
  if (typeof raw !== "string" || raw.length > 64) {
    throw new OwnerzError("invalid_username", "Username must be 3-24 chars: lowercase letters, digits, underscore, starting with a letter");
  }
  const name = raw.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,23}$/.test(name)) {
    throw new OwnerzError("invalid_username", "Username must be 3-24 chars: lowercase letters, digits, underscore, starting with a letter");
  }
  if (RESERVED.has(name)) throw new OwnerzError("username_reserved", `@${name} is reserved`);
  return name;
}

/** Anti-squatting price by length, in credits (100 credits ≈ ~USD 1 estimated reference; credits only, no external cash value). */
export function usernameCredits(username: string): number {
  if (typeof username !== "string" || username.length < 3 || username.length > 24) {
    throw new OwnerzError("invalid_username", "Username must be 3-24 chars: lowercase letters, digits, underscore, starting with a letter");
  }
  const len = username.length;
  if (len <= 3) return 5000;
  if (len === 4) return 2500;
  if (len === 5) return 1000;
  if (len <= 7) return 500;
  return 200;
}

async function validatePublicKeyJwk(raw: unknown): Promise<string> {
  let jwk: any = raw;
  if (typeof raw === "string") {
    if (raw.length > 1024) throw new OwnerzError("invalid_public_key", "public_key_jwk is too large");
    try { jwk = JSON.parse(raw); } catch { /* fallthrough */ }
  }
  // P-256 coordinates are exactly 32 bytes: 43-char base64url, no padding.
  // Anything else can never prove ownership, so reject before charging.
  const coord = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)
    && (() => { try { return fromBase64(value).length === 32; } catch { return false; } })();
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk) || Object.keys(jwk).length > 16
      || jwk.kty !== "EC" || jwk.crv !== "P-256" || !coord(jwk.x) || !coord(jwk.y) || "d" in jwk) {
    throw new OwnerzError("invalid_public_key", "public_key_jwk must be an ECDSA P-256 public JWK (kty EC, crv P-256, x, y) with no private component");
  }
  const canonical = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
  // Prove the point is on the P-256 curve before charging: coordinates
  // that merely decode to 32 bytes can otherwise register a name to a
  // key nobody can ever sign with. Registration additionally requires
  // proof of possession over a server challenge (see below).
  try {
    await crypto.subtle.importKey("jwk", canonical, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    throw new OwnerzError("invalid_public_key", "public_key_jwk must be an ECDSA P-256 public JWK (kty EC, crv P-256, x, y) with no private component");
  }
  return JSON.stringify(canonical);
}

const isNotSupported = (error: unknown) =>
  error instanceof Error && error.name === "NotSupportedError";

async function importMlDsa44PublicKey(spki: Uint8Array): Promise<CryptoKey> {
  return (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)(
    "spki", spki, { name: "ML-DSA-44" }, false, ["verify"],
  );
}

/**
 * Validate the optional ML-DSA-44 public key. Absent (undefined/null)
 * means a legacy ECDSA-only credential; anything else must be base64
 * (standard or url-safe) SPKI of exactly ML_DSA_44_SPKI_BYTES, proven
 * by importing it in Web Crypto when the runtime supports ML-DSA-44.
 * When the algorithm is unavailable, the canonical SPKI header is
 * checked instead so garbage is never stored. Returns canonical
 * standard base64 for storage, or null when absent.
 */
async function validatePqcPublicKeySpki(raw: unknown): Promise<string | null> {
  if (raw === undefined || raw === null) return null;
  const invalid = () => new OwnerzError(
    "invalid_pqc_public_key",
    `pqc_public_key_spki must be base64 ML-DSA-44 SubjectPublicKeyInfo (${ML_DSA_44_SPKI_BYTES} bytes decoded); omit it for an ECDSA-only credential`,
  );
  if (typeof raw !== "string") throw invalid();
  const value = raw.trim();
  // 1334 bytes encode to 1780 base64 chars; bound before decoding.
  if (!value || value.length > 2048 || !/^[A-Za-z0-9+/=_-]+$/.test(value)) throw invalid();
  let spki: Uint8Array;
  try { spki = fromBase64(value); } catch { throw invalid(); }
  if (spki.length !== ML_DSA_44_SPKI_BYTES) throw invalid();
  try {
    await importMlDsa44PublicKey(spki);
  } catch (error) {
    if (!isNotSupported(error)) throw invalid();
    if (!ML_DSA_44_SPKI_HEADER.every((byte, i) => spki[i] === byte)) throw invalid();
  }
  return toBase64(spki);
}

/**
 * Stored PQC key from a username row, fail-closed. Absent column
 * (pre-migration row) or NULL means a legacy ECDSA-only credential.
 * Any other value must be a well-formed ML-DSA-44 SPKI: a present but
 * corrupt value (empty string, wrong type, bad base64, wrong length)
 * must never silently downgrade a dual credential to ECDSA-only.
 */
function storedPqcSpki(row: Record<string, unknown>): string | null {
  const value = row.pqc_public_key_spki;
  if (value === undefined || value === null) return null;
  const corrupt = () => new OwnerzError(
    "username_credential_corrupt",
    "Stored username credential is corrupt; ownership cannot be proven for this name right now",
    500,
  );
  if (typeof value !== "string" || !value || value.length > 2048 || !/^[A-Za-z0-9+/=_-]+$/.test(value)) {
    throw corrupt();
  }
  let spki: Uint8Array;
  try { spki = fromBase64(value); } catch { throw corrupt(); }
  if (spki.length !== ML_DSA_44_SPKI_BYTES) throw corrupt();
  return value;
}

/** SHA-512 of the SPKI bytes, truncated to 32 hex chars (128 bits). */
export async function pqcFingerprint(spkiBase64: string): Promise<string> {
  if (typeof spkiBase64 !== "string" || spkiBase64.length > 2048
      || !/^[A-Za-z0-9+/=_-]+$/.test(spkiBase64)) {
    throw new OwnerzError("invalid_pqc_public_key", `pqc_public_key_spki must be base64 ML-DSA-44 SubjectPublicKeyInfo (${ML_DSA_44_SPKI_BYTES} bytes decoded)`);
  }
  const spki = fromBase64(spkiBase64);
  if (spki.length !== ML_DSA_44_SPKI_BYTES) {
    throw new OwnerzError("invalid_pqc_public_key", `pqc_public_key_spki must be base64 ML-DSA-44 SubjectPublicKeyInfo (${ML_DSA_44_SPKI_BYTES} bytes decoded)`);
  }
  const digest = await crypto.subtle.digest("SHA-512", spki as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function charge(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    timestamp: ts,
    ledger: { kind: "username_registration", reference, timestamp: ts },
    insufficientMessage: "Insufficient credits to register this username",
  });
}
async function refund(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    ledger: { kind: "username_registration_refund", reference, timestamp: ts },
  });
}

async function fingerprint(jwkJson: string): Promise<string> {
  return (await sha512Hex(jwkJson)).slice(0, 32);
}

async function publicView(row: Record<string, unknown>, origin: string) {
  // Rows read before migration 0022 simply lack the column: legacy.
  // A present-but-corrupt PQC key fails closed instead of downgrading.
  const pqcSpki = storedPqcSpki(row);
  const username = typeof row.username === "string" ? row.username : "";
  if (!/^[a-z][a-z0-9_]{2,23}$/.test(username)) {
    throw new OwnerzError("username_credential_corrupt", "Stored username credential is corrupt", 500);
  }
  // Fingerprint the canonical validated key, never an unbounded or
  // malformed stored blob.
  let canonicalJwk: string;
  try {
    canonicalJwk = await validatePublicKeyJwk(row.public_key_jwk);
  } catch {
    throw new OwnerzError("username_credential_corrupt", "Stored username credential is corrupt", 500);
  }
  const createdAt = Number(row.created_at);
  return {
    username: `@${username}`,
    profile_url: `${origin}/u/${username}`,
    display_name: typeof row.display_name === "string" ? row.display_name.slice(0, 60) : null,
    // Only ever publish a syntactically valid payout address.
    payout_address: typeof row.payout_address === "string"
      ? normalizeStarknetAddressOrNull(row.payout_address) : null,
    status: typeof row.status === "string" ? row.status.slice(0, 32) : "unknown",
    credential: pqcSpki
      ? "private_bearer_ecdsa_p256_ml_dsa_44_dual"
      : "private_bearer_ecdsa_p256",
    soulbound: false,
    delivered_via_strk20_pool: false,
    public_key_fingerprint: await fingerprint(canonicalJwk),
    pqc_required: Boolean(pqcSpki),
    pqc_algorithm: pqcSpki ? "ML-DSA-44" : null,
    pqc_public_key_fingerprint: pqcSpki ? await pqcFingerprint(pqcSpki) : null,
    created_at: Number.isFinite(createdAt) ? createdAt : 0,
    note: USERNAME_NOTE,
  };
}

export async function checkUsername(env: Env, raw: unknown, origin: string) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT username FROM usernames WHERE username = ?").bind(username).first();
  const credits = usernameCredits(username);
  return {
    username: `@${username}`, available: !row,
    registration_credits: credits, usd_reference: credits / 100,
    profile_url: `${origin}/u/${username}`, note: USERNAME_NOTE,
  };
}


async function registrationMessage(auth: AuthContext, username: string, publicKey: string, pqcPublicKey: string | null, nonce: string) {
  return `OWNERZ_USERNAME_REGISTER_V1:${auth.accountId}:${username}:${await sha512Hex(publicKey)}:${pqcPublicKey ? await sha512Hex(pqcPublicKey) : "-"}:${nonce}`;
}

/** Issue a single-use registration proof-of-possession challenge. */
export async function usernameRegistrationChallenge(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  const username = normalizeUsername(input.username);
  const publicKey = await validatePublicKeyJwk(input.public_key_jwk);
  const pqcPublicKey = await validatePqcPublicKeySpki(input.pqc_public_key_spki);
  const existing = await env.DB.prepare("SELECT username FROM usernames WHERE username = ?").bind(username).first();
  if (existing) throw new OwnerzError("username_taken", `@${username} is already registered`, 409);
  const challengeId = id("uchal"); const nonce = randomToken(24); const ts = now();
  await env.DB.prepare("DELETE FROM username_challenges WHERE username = ? AND expires_at <= ?").bind(username, ts).run();
  const issued = await env.DB.prepare(
    `INSERT INTO username_challenges (id, username, nonce, expires_at, created_at)
     SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM username_challenges
       WHERE username = ? AND used_at IS NULL AND expires_at > ?) < 20`,
  ).bind(challengeId, username, nonce, ts + 300, ts, username, ts).run();
  if (!issued.meta.changes) throw new OwnerzError("rate_limited", "Too many registration challenges for this username; wait and retry", 429);
  return {
    username: `@${username}`, challenge_id: challengeId, nonce, expires_at: ts + 300,
    sign_this: await registrationMessage(auth, username, publicKey, pqcPublicKey, nonce),
    algorithm: pqcPublicKey
      ? "ECDSA P-256 with SHA-256, signature_base64 (raw r||s), AND ML-DSA-44, pqc_signature_base64; both over sign_this"
      : "ECDSA P-256 with SHA-256, signature_base64 (raw r||s) over sign_this",
    pqc_required: Boolean(pqcPublicKey),
    required_signatures: pqcPublicKey ? ["ecdsa_p256", "ml_dsa_44"] : ["ecdsa_p256"],
  };
}

export async function registerUsername(env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string) {
  const username = normalizeUsername(input.username);
  const publicKey = await validatePublicKeyJwk(input.public_key_jwk);
  const pqcPublicKey = await validatePqcPublicKeySpki(input.pqc_public_key_spki);
  const credits = usernameCredits(username);
  // Reject, never silently truncate: two keys differing only past the
  // bound must not collide into one idempotency record.
  if (input.idempotency_key !== undefined && input.idempotency_key !== null
      && input.idempotency_key !== ""
      && (typeof input.idempotency_key !== "string" || input.idempotency_key.length > 128)) {
    throw new OwnerzError("invalid_idempotency_key", "idempotency_key must be a string of at most 128 characters");
  }
  const idempotencyKey = typeof input.idempotency_key === "string" && input.idempotency_key
    ? input.idempotency_key : null;
  if (idempotencyKey) {
    const prior = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? AND idempotency_key = ?")
      .bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (prior) {
      const priorPqc = storedPqcSpki(prior);
      if (String(prior.username) !== username || String(prior.public_key_jwk) !== publicKey
          || priorPqc !== pqcPublicKey) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key already used with different input", 409);
      }
      const view = await publicView(prior, origin);
      return { ...view, credits_charged: 0, replayed: true, qr_svg: qrSvg(view.profile_url) };
    }
  }
  const existing = await env.DB.prepare("SELECT username FROM usernames WHERE username = ?").bind(username).first();
  if (existing) throw new OwnerzError("username_taken", `@${username} is already registered`, 409);
  const owned = await env.DB.prepare("SELECT COUNT(*) AS n FROM usernames WHERE account_id = ?").bind(auth.accountId).first<Record<string, number>>();
  if (Number(owned?.n ?? 0) >= 5) throw new OwnerzError("too_many_usernames", "At most 5 usernames per account in the lab", 429);
  // Proof of possession is mandatory for every new registration and is
  // verified before charging. The challenge binds account, username,
  // and both public keys, so a proof cannot be replayed for another
  // name, account, or key. Idempotent replays above need no new proof.
  const challengeId = typeof input.challenge_id === "string" && input.challenge_id.length <= 128 ? input.challenge_id : "";
  const challenge = challengeId
    ? await env.DB.prepare("SELECT * FROM username_challenges WHERE id = ? AND username = ?").bind(challengeId, username).first<Record<string, unknown>>()
    : null;
  const challengeExpires = Number(challenge?.expires_at);
  if (!challenge || challenge.used_at || !Number.isFinite(challengeExpires) || challengeExpires <= now()
      || typeof challenge.nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(challenge.nonce)) {
    throw new OwnerzError("registration_proof_required", "Registration requires proof of possession: request a registration challenge, sign sign_this with the private key(s), then retry with challenge_id and signature_base64 (plus pqc_signature_base64 for a dual credential). No credits were charged.", 409);
  }
  await verifyUsernameProof(
    { public_key_jwk: publicKey, pqc_public_key_spki: pqcPublicKey },
    await registrationMessage(auth, username, publicKey, pqcPublicKey, challenge.nonce), input);
  const ts = now();
  await charge(env, auth, credits, `username:${username}`, ts);
  let inserted;
  try {
    // The PQC column is only referenced when a dual credential is
    // registered, so legacy registration also works on a database
    // where migration 0022 has not been applied yet. The per-account
    // cap is re-checked atomically in the INSERT so concurrent
    // registrations cannot both pass the count check above.
    const capGuard = `WHERE (SELECT COUNT(*) FROM usernames WHERE account_id = ?) < 5`;
    if (pqcPublicKey) {
      inserted = await env.DB.prepare(
        `INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
         SELECT ?, ?, ?, ?, NULL, NULL, 'active', ?, ?, ?, ? ${capGuard}`,
      ).bind(username, auth.accountId, publicKey, pqcPublicKey, credits, idempotencyKey, ts, ts, auth.accountId).run();
    } else {
      inserted = await env.DB.prepare(
        `INSERT INTO usernames (username, account_id, public_key_jwk, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
         SELECT ?, ?, ?, NULL, NULL, 'active', ?, ?, ?, ? ${capGuard}`,
      ).bind(username, auth.accountId, publicKey, credits, idempotencyKey, ts, ts, auth.accountId).run();
    }
  } catch (error) {
    await refund(env, auth, credits, `username:${username}`, ts);
    // A concurrent registration with the same idempotency key won the
    // race: replay its result instead of reporting the name as taken.
    if (idempotencyKey) {
      const prior = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? AND idempotency_key = ?")
        .bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
      if (prior && String(prior.username) === username
          && String(prior.public_key_jwk) === publicKey
          && storedPqcSpki(prior) === pqcPublicKey) {
        const view = await publicView(prior, origin);
        return { ...view, credits_charged: 0, replayed: true, qr_svg: qrSvg(view.profile_url) };
      }
      if (prior) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key already used with different input", 409);
      }
    }
    throw new OwnerzError("username_taken", `@${username} was just registered by someone else; credits refunded`, 409);
  }
  if (!inserted.meta.changes) {
    await refund(env, auth, credits, `username:${username}`, ts);
    throw new OwnerzError("too_many_usernames", "At most 5 usernames per account in the lab; credits refunded", 429);
  }
  await env.DB.prepare("UPDATE username_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now(), challengeId).run();
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  const view = await publicView(row!, origin);
  const balanceCredits = await availableCredits(env, auth);
  return {
    ...view, credits_charged: credits,
    balance_credits: balanceCredits,
    qr_svg: qrSvg(view.profile_url),
    private_key_warning: pqcPublicKey
      ? "Your ECDSA and ML-DSA-44 private keys were generated on your device and never sent to Ownerz. Back up BOTH now: proving ownership needs both signatures, losing either loses @"+username+", and anyone holding both controls the name."
      : "Your private key was generated on your device and never sent to Ownerz. Back it up now: losing it loses @"+username+", and anyone holding it controls the name.",
  };
}

export async function listUsernames(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? ORDER BY created_at DESC LIMIT 20")
    .bind(auth.accountId).all<Record<string, unknown>>();
  const usernames = [];
  for (const row of rows.results) usernames.push(await publicView(row, origin));
  return { usernames };
}

export async function resolveUsername(env: Env, raw: unknown, origin: string) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  return publicView(row, origin);
}

export async function usernameChallenge(env: Env, raw: unknown) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ? AND status = 'active'")
    .bind(username).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const pqcRequired = storedPqcSpki(row) !== null;
  const challengeId = id("uchal");
  const nonce = randomToken(24);
  const ts = now();
  // Expired challenges for this name never accumulate, and live rows
  // are capped atomically (same backstop pattern as channel identity
  // challenges) so unauthenticated issuance cannot grow the table
  // without bound behind the per-IP rate limit.
  await env.DB.prepare("DELETE FROM username_challenges WHERE username = ? AND expires_at <= ?")
    .bind(username, ts).run();
  const issued = await env.DB.prepare(
    `INSERT INTO username_challenges (id, username, nonce, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM username_challenges
              WHERE username = ? AND used_at IS NULL AND expires_at > ?) < 20`,
  ).bind(challengeId, username, nonce, ts + 300, ts, username, ts).run();
  if (!issued.meta.changes) {
    throw new OwnerzError("rate_limited", "Too many challenges requested for this username; wait and retry", 429);
  }
  return {
    username: `@${username}`, challenge_id: challengeId, nonce, expires_at: ts + 300,
    sign_this: `OWNERZ_USERNAME_V1:${username}:${nonce}`,
    algorithm: pqcRequired
      ? "ECDSA P-256 with SHA-256, signature_base64 (raw r||s), AND ML-DSA-44, pqc_signature_base64; both over sign_this"
      : "ECDSA P-256 with SHA-256, signature base64 (raw r||s)",
    pqc_required: pqcRequired,
    pqc_algorithm: pqcRequired ? "ML-DSA-44" : null,
    required_signatures: pqcRequired ? ["ecdsa_p256", "ml_dsa_44"] : ["ecdsa_p256"],
  };
}

async function verifySignature(publicKeyJwk: string, message: string, signatureB64: string): Promise<boolean> {
  // Raw P-256 r||s is exactly 64 bytes (~88 base64 chars); bound
  // before decoding so an oversize signature costs nothing.
  if (typeof signatureB64 !== "string" || !signatureB64 || signatureB64.length > 128
      || !/^[A-Za-z0-9+/=_-]+$/.test(signatureB64.trim())) return false;
  let signature: Uint8Array;
  try { signature = fromBase64(signatureB64.trim()); } catch { return false; }
  if (signature.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("jwk", JSON.parse(publicKeyJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key,
      signature as BufferSource,
      new TextEncoder().encode(message) as BufferSource,
    );
  } catch { return false; }
}

type PqcVerifyResult = "ok" | "invalid" | "unavailable";

/**
 * Verify an ML-DSA-44 signature over the challenge message. Fails
 * closed: a runtime without ML-DSA-44 reports "unavailable" so the
 * caller rejects instead of silently downgrading to ECDSA-only.
 */
async function verifyPqcSignature(spkiBase64: string, message: string, signatureB64: string): Promise<PqcVerifyResult> {
  // 2420 bytes encode to ~3228 base64 chars; bound before decoding.
  if (!signatureB64 || signatureB64.length > 4096 || !/^[A-Za-z0-9+/=_-]+$/.test(signatureB64.trim())) return "invalid";
  let signature: Uint8Array;
  let spki: Uint8Array;
  try {
    signature = fromBase64(signatureB64.trim());
    spki = fromBase64(spkiBase64);
  } catch { return "invalid"; }
  if (signature.length !== ML_DSA_44_SIGNATURE_BYTES || spki.length !== ML_DSA_44_SPKI_BYTES) return "invalid";
  try {
    const key = await importMlDsa44PublicKey(spki);
    const ok = await crypto.subtle.verify(
      { name: "ML-DSA-44" } as unknown as AlgorithmIdentifier, key,
      signature as BufferSource,
      new TextEncoder().encode(message) as BufferSource,
    );
    return ok ? "ok" : "invalid";
  } catch (error) {
    return isNotSupported(error) ? "unavailable" : "invalid";
  }
}

/**
 * Verify an ownership proof over an arbitrary domain-separated message
 * against a username row: ECDSA P-256 always, plus ML-DSA-44 when the
 * name is a dual credential (mandatory, fail-closed). Legacy rows
 * without a PQC key verify ECDSA-only; a stray pqc_signature_base64
 * sent for them is ignored. Used by profile proofs and by optional
 * signed @username identity inside private channels, where the message
 * binds channel + member so a proof cannot be replayed elsewhere.
 * Returns whether the credential is PQC (dual), for honest badging.
 */
export async function verifyUsernameProof(
  row: Record<string, unknown>, message: string, input: Record<string, unknown>,
): Promise<{ pqc_required: boolean }> {
  if (typeof message !== "string" || !message || message.length > 1024) {
    throw new OwnerzError("invalid_signature", "Signature does not match the registered public key", 403);
  }
  // Corrupt stored credential material fails closed with its own
  // error, never as an ECDSA-only downgrade or a generic bad signature.
  const pqcSpki = storedPqcSpki(row);
  let canonicalJwk: string;
  try {
    canonicalJwk = await validatePublicKeyJwk(row.public_key_jwk);
  } catch {
    throw new OwnerzError("username_credential_corrupt", "Stored username credential is corrupt; ownership cannot be proven for this name right now", 500);
  }
  const signature = typeof input.signature_base64 === "string" ? input.signature_base64 : "";
  const ok = await verifySignature(canonicalJwk, message, signature);
  if (!ok) throw new OwnerzError("invalid_signature", "Signature does not match the registered public key", 403);
  if (pqcSpki) {
    const pqcSignature = typeof input.pqc_signature_base64 === "string" ? input.pqc_signature_base64 : "";
    if (!pqcSignature) {
      throw new OwnerzError("pqc_signature_required", "This username is a dual ECDSA + ML-DSA-44 credential: pqc_signature_base64 is required alongside signature_base64", 403);
    }
    const pqc = await verifyPqcSignature(pqcSpki, message, pqcSignature);
    if (pqc === "unavailable") {
      throw new OwnerzError("pqc_verification_unavailable", "ML-DSA-44 verification is unavailable in this runtime; ownership cannot be proven for a dual credential right now", 503);
    }
    if (pqc !== "ok") {
      throw new OwnerzError("invalid_pqc_signature", "ML-DSA-44 signature does not match the registered PQC public key", 403);
    }
  }
  return { pqc_required: Boolean(pqcSpki) };
}

/** Active username row or null; used by channel identity proofs. */
export async function activeUsernameRow(env: Env, username: string) {
  if (typeof username !== "string" || username.length > 64) return null;
  return env.DB.prepare("SELECT * FROM usernames WHERE username = ? AND status = 'active'")
    .bind(username).first<Record<string, unknown>>();
}

/** Verify ownership; optionally apply a signed profile update in the same proof. */
export async function verifyUsername(env: Env, raw: unknown, input: Record<string, unknown>, origin: string) {
  const username = normalizeUsername(raw);
  // Validate the optional profile update before anything is consumed:
  // an invalid display name or payout address must not burn the
  // single-use challenge. Reject oversize values, never truncate.
  let profileUpdate: { displayName: string | null | undefined; payout: string | null | undefined } | null = null;
  if (input.display_name !== undefined || input.payout_address !== undefined) {
    let displayName: string | null | undefined;
    if (input.display_name === null) {
      displayName = null;
    } else if (input.display_name !== undefined) {
      if (typeof input.display_name !== "string" || input.display_name.length > 120
          || /[\u0000-\u001f\u007f]/.test(input.display_name)) {
        throw new OwnerzError("invalid_display_name", "display_name must be a string of at most 60 characters with no control characters");
      }
      const trimmed = input.display_name.trim();
      if (trimmed.length > 60) {
        throw new OwnerzError("invalid_display_name", "display_name must be a string of at most 60 characters with no control characters");
      }
      displayName = trimmed || null;
    }
    let payout: string | null | undefined;
    if (input.payout_address !== undefined) {
      if (input.payout_address === null || input.payout_address === "") {
        payout = null;
      } else if (typeof input.payout_address !== "string" || input.payout_address.length > 80
          || !(payout = normalizeStarknetAddressOrNull(input.payout_address))) {
        throw new OwnerzError("invalid_address", "payout_address must be a valid Starknet address or empty to clear");
      }
    }
    profileUpdate = { displayName, payout };
  }
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  if (!row || row.status !== "active") throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const challengeId = typeof input.challenge_id === "string" && input.challenge_id.length <= 128
    ? input.challenge_id : "";
  const challenge = challengeId
    ? await env.DB.prepare("SELECT * FROM username_challenges WHERE id = ? AND username = ?")
      .bind(challengeId, username).first<Record<string, unknown>>()
    : null;
  const challengeExpires = Number(challenge?.expires_at);
  if (!challenge || challenge.used_at || !Number.isFinite(challengeExpires) || challengeExpires <= now()
      || typeof challenge.nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(challenge.nonce)) {
    throw new OwnerzError("challenge_expired", "Challenge missing, used, or expired; request a new one", 409);
  }
  const message = `OWNERZ_USERNAME_V1:${username}:${challenge.nonce}`;
  // Checked before the challenge is consumed so a missing/invalid PQC
  // signature can be retried on the same challenge.
  await verifyUsernameProof(row, message, input);
  // Atomic single-use claim: a concurrent replay of the same proof must
  // lose here, not apply its profile update twice.
  const claimed = await env.DB.prepare(
    "UPDATE username_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL",
  ).bind(now(), challenge.id).run();
  if (!claimed.meta.changes) {
    throw new OwnerzError("challenge_expired", "Challenge missing, used, or expired; request a new one", 409);
  }
  let updated = false;
  if (profileUpdate) {
    const displayName = profileUpdate.displayName === undefined
      ? (typeof row.display_name === "string" ? row.display_name.slice(0, 60) : null)
      : profileUpdate.displayName;
    const payout = profileUpdate.payout === undefined
      ? (typeof row.payout_address === "string" ? normalizeStarknetAddressOrNull(row.payout_address) : null)
      : profileUpdate.payout;
    await env.DB.prepare("UPDATE usernames SET display_name = ?, payout_address = ?, updated_at = ? WHERE username = ?")
      .bind(displayName, payout, now(), username).run();
    updated = true;
  }
  const fresh = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  const view = await publicView(fresh!, origin);
  return { ...view, ownership_verified: true, profile_updated: updated };
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function usernameProfilePage(view: Awaited<ReturnType<typeof resolveUsername>>): string {
  // Honest signal only: the badge means controlling this name requires
  // an ML-DSA-44 post-quantum signature (dual credential). It is not an
  // identity verification and does not make the funding rails PQC.
  const pqcBadge = view.pqc_required
    ? ` <span class="pqc-badge" title="PQC-signed: controlling this username requires an ML-DSA-44 post-quantum signature in addition to ECDSA P-256. It does not verify identity and does not make payment rails post-quantum." style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle;margin-left:10px;padding:4px 10px 4px 6px;border:1px solid rgba(112,145,255,.45);border-radius:2px;background:rgba(112,145,255,.10);font-size:13px;font-weight:600;letter-spacing:.02em;white-space:nowrap"><img src="/assets/ownerz-butterfly-favicon-32.png?v=${FAVICON_VERSION}" alt="" width="20" height="20" style="display:block">PQC-signed</span>`
    : "";
  const body = `<main class="card center">
    <p class="eyebrow">// Ownerz username · private bearer credential</p>
    <h1>${esc(view.username)}${pqcBadge}</h1>
    ${view.display_name ? `<p class="amount" style="font-size:clamp(18px,4vw,26px)">${esc(String(view.display_name))}</p>` : ""}
    <p class="small">Status: ${esc(String(view.status))} · key fingerprint <code>${esc(String(view.public_key_fingerprint))}</code></p>
    ${view.pqc_required ? `<p class="small">Dual credential: ECDSA P-256 + ML-DSA-44 · PQC key fingerprint <code>${esc(String(view.pqc_public_key_fingerprint))}</code></p>` : ""}
    ${view.payout_address ? `<p class="small">Payout address (set by owner): <code>${esc(String(view.payout_address))}</code></p>` : `<p class="small">No payout address published. The owner can add one with a signed update.</p>`}
    <div class="qr">${qrSvg(view.profile_url)}</div>
    <p class="small"><code>${esc(view.profile_url)}</code> <button type="button" class="copy-btn" data-copy="${esc(view.profile_url)}" style="width:auto;margin:0">Copy link</button></p>
    <p class="small">${esc(view.note)}</p>
  </main>`;
  return pageShell(view.username, "/app", body);
}
