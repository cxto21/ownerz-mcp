import { fromBase64, randomToken, sha256Hex, toBase64 } from "./crypto";
import { normalizeStarknetAddressOrNull } from "./payments";
import { pageShell, qrSvg } from "./payment-links";
import { FAVICON_VERSION } from "./site-meta";
import { OwnerzError, type AuthContext, type Env } from "./types";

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
  const name = String(raw ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,23}$/.test(name)) {
    throw new OwnerzError("invalid_username", "Username must be 3-24 chars: lowercase letters, digits, underscore, starting with a letter");
  }
  if (RESERVED.has(name)) throw new OwnerzError("username_reserved", `@${name} is reserved`);
  return name;
}

/** Anti-squatting price by length, in credits (100 = USD 1). */
export function usernameCredits(username: string): number {
  const len = username.length;
  if (len <= 3) return 5000;
  if (len === 4) return 2500;
  if (len === 5) return 1000;
  if (len <= 7) return 500;
  return 200;
}

function validatePublicKeyJwk(raw: unknown): string {
  let jwk: any = raw;
  if (typeof raw === "string") {
    if (raw.length > 1024) throw new OwnerzError("invalid_public_key", "public_key_jwk is too large");
    try { jwk = JSON.parse(raw); } catch { /* fallthrough */ }
  }
  // P-256 coordinates are exactly 32 bytes: 43-char base64url, no padding.
  // Anything else can never prove ownership, so reject before charging.
  const coord = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)
    && (() => { try { return fromBase64(value).length === 32; } catch { return false; } })();
  if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || !coord(jwk.x) || !coord(jwk.y) || "d" in jwk) {
    throw new OwnerzError("invalid_public_key", "public_key_jwk must be an ECDSA P-256 public JWK (kty EC, crv P-256, x, y) with no private component");
  }
  return JSON.stringify({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y });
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

/** SHA-512 of the SPKI bytes, truncated to 32 hex chars (128 bits). */
export async function pqcFingerprint(spkiBase64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", fromBase64(spkiBase64) as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function charge(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(credits, credits, auth.accountId, credits).run();
  if (!debit.meta.changes) {
    const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?").bind(auth.accountId).first<Record<string, number>>();
    throw new OwnerzError("insufficient_balance", "Insufficient credits to register this username", 402, {
      balance_credits: row ? Number(row.balance_credits) : 0, estimated_cost_credits: credits, topup_tool: "create_topup",
    });
  }
  const spendKey = await env.DB.prepare(
    "UPDATE api_keys SET spent_credits = spent_credits + ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits",
  ).bind(credits, auth.apiKeyId, ts, credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
      .bind(credits, credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  await env.DB.prepare(
    "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, 'username_registration', ?, ?, ?)",
  ).bind(id("led"), auth.accountId, -credits, reference, ts).run();
}
async function refund(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?").bind(credits, credits, auth.accountId),
    env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, 'username_registration_refund', ?, ?, ?)").bind(id("led"), auth.accountId, credits, reference, ts),
  ]);
}

async function fingerprint(jwkJson: string): Promise<string> {
  return (await sha256Hex(jwkJson)).slice(0, 16);
}

async function publicView(row: Record<string, unknown>, origin: string) {
  // Rows read before migration 0022 simply lack the column: legacy.
  const pqcSpki = typeof row.pqc_public_key_spki === "string" && row.pqc_public_key_spki
    ? row.pqc_public_key_spki : null;
  return {
    username: `@${row.username}`,
    profile_url: `${origin}/u/${row.username}`,
    display_name: row.display_name ?? null,
    payout_address: row.payout_address ?? null,
    status: row.status,
    credential: pqcSpki
      ? "private_bearer_ecdsa_p256_ml_dsa_44_dual"
      : "private_bearer_ecdsa_p256",
    soulbound: false,
    delivered_via_strk20_pool: false,
    public_key_fingerprint: await fingerprint(String(row.public_key_jwk)),
    pqc_required: Boolean(pqcSpki),
    pqc_algorithm: pqcSpki ? "ML-DSA-44" : null,
    pqc_public_key_fingerprint: pqcSpki ? await pqcFingerprint(pqcSpki) : null,
    created_at: Number(row.created_at),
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

export async function registerUsername(env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string) {
  const username = normalizeUsername(input.username);
  const publicKey = validatePublicKeyJwk(input.public_key_jwk);
  const pqcPublicKey = await validatePqcPublicKeySpki(input.pqc_public_key_spki);
  const credits = usernameCredits(username);
  const idempotencyKey = input.idempotency_key ? String(input.idempotency_key).slice(0, 128) : null;
  if (idempotencyKey) {
    const prior = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? AND idempotency_key = ?")
      .bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (prior) {
      const priorPqc = typeof prior.pqc_public_key_spki === "string" && prior.pqc_public_key_spki
        ? prior.pqc_public_key_spki : null;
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
  const ts = now();
  await charge(env, auth, credits, `username:${username}`, ts);
  try {
    // The PQC column is only referenced when a dual credential is
    // registered, so legacy registration also works on a database
    // where migration 0022 has not been applied yet.
    if (pqcPublicKey) {
      await env.DB.prepare(
        `INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, 'active', ?, ?, ?, ?)`,
      ).bind(username, auth.accountId, publicKey, pqcPublicKey, credits, idempotencyKey, ts, ts).run();
    } else {
      await env.DB.prepare(
        `INSERT INTO usernames (username, account_id, public_key_jwk, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, 'active', ?, ?, ?, ?)`,
      ).bind(username, auth.accountId, publicKey, credits, idempotencyKey, ts, ts).run();
    }
  } catch (error) {
    await refund(env, auth, credits, `username:${username}`, ts);
    throw new OwnerzError("username_taken", `@${username} was just registered by someone else; credits refunded`, 409);
  }
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  const view = await publicView(row!, origin);
  const balance = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?").bind(auth.accountId).first<Record<string, number>>();
  return {
    ...view, credits_charged: credits,
    balance_credits: balance ? Number(balance.balance_credits) : null,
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
  const pqcRequired = typeof row.pqc_public_key_spki === "string" && Boolean(row.pqc_public_key_spki);
  const challengeId = id("uchal");
  const nonce = randomToken(24);
  const ts = now();
  await env.DB.prepare("INSERT INTO username_challenges (id, username, nonce, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(challengeId, username, nonce, ts + 300, ts).run();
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
  try {
    const key = await crypto.subtle.importKey("jwk", JSON.parse(publicKeyJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key,
      fromBase64(signatureB64) as BufferSource,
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
  const ok = await verifySignature(String(row.public_key_jwk), message, String(input.signature_base64 ?? ""));
  if (!ok) throw new OwnerzError("invalid_signature", "Signature does not match the registered public key", 403);
  const pqcSpki = typeof row.pqc_public_key_spki === "string" && row.pqc_public_key_spki
    ? row.pqc_public_key_spki : null;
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
  return env.DB.prepare("SELECT * FROM usernames WHERE username = ? AND status = 'active'")
    .bind(username).first<Record<string, unknown>>();
}

/** Verify ownership; optionally apply a signed profile update in the same proof. */
export async function verifyUsername(env: Env, raw: unknown, input: Record<string, unknown>, origin: string) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const challenge = await env.DB.prepare("SELECT * FROM username_challenges WHERE id = ? AND username = ?")
    .bind(String(input.challenge_id ?? ""), username).first<Record<string, unknown>>();
  if (!challenge || challenge.used_at || Number(challenge.expires_at) <= now()) {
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
  if (input.display_name !== undefined || input.payout_address !== undefined) {
    const displayName = input.display_name === undefined ? row.display_name
      : (String(input.display_name).trim().slice(0, 60) || null);
    let payout = row.payout_address as string | null;
    if (input.payout_address !== undefined) {
      payout = input.payout_address ? normalizeStarknetAddressOrNull(String(input.payout_address)) : null;
      if (input.payout_address && !payout) throw new OwnerzError("invalid_address", "payout_address must be a valid Starknet address or empty to clear");
    }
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
    ? ` <span class="pqc-badge" title="PQC-signed: controlling this username requires an ML-DSA-44 post-quantum signature in addition to ECDSA P-256. It does not verify identity and does not make payment rails post-quantum." style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle;margin-left:10px;padding:4px 10px 4px 6px;border:1px solid rgba(20,220,190,.45);border-radius:999px;background:rgba(20,220,190,.10);font-size:13px;font-weight:600;letter-spacing:.02em;white-space:nowrap"><img src="/assets/ownerz-butterfly-favicon-32.png?v=${FAVICON_VERSION}" alt="" width="20" height="20" style="display:block">PQC-signed</span>`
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
