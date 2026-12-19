import { fromBase64, randomToken, sha256Hex } from "./crypto";
import { normalizeStarknetAddressOrNull } from "./payments";
import { pageShell, qrSvg } from "./payment-links";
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
 */

export const USERNAME_NOTE =
  "Private bearer username credential: ownership is an ECDSA keypair generated on your device; only the public key is stored and no wallet is shown publicly. It is NOT strict soulbound and NOT delivered through the STRK20 pool: pool notes are fungible ERC-20 amounts that can be privately transferred or withdrawn elsewhere, so a shielded token can never be soulbound. Whoever holds the private key controls the name; losing it loses the name. Ownerz knows which account paid the registration credits; funding those credits via private STRK20 top-up hides the payer on-chain.";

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
  if (typeof raw === "string") { try { jwk = JSON.parse(raw); } catch { /* fallthrough */ } }
  if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string"
      || jwk.x.length > 100 || jwk.y.length > 100 || "d" in jwk) {
    throw new OwnerzError("invalid_public_key", "public_key_jwk must be an ECDSA P-256 public JWK (kty EC, crv P-256, x, y) with no private component");
  }
  return JSON.stringify({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y });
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

function publicView(row: Record<string, unknown>, origin: string) {
  return {
    username: `@${row.username}`,
    profile_url: `${origin}/u/${row.username}`,
    display_name: row.display_name ?? null,
    payout_address: row.payout_address ?? null,
    status: row.status,
    credential: "private_bearer_ecdsa_p256",
    soulbound: false,
    delivered_via_strk20_pool: false,
    public_key_fingerprint: null as string | null,
    created_at: Number(row.created_at),
    note: USERNAME_NOTE,
  };
}
async function fingerprint(jwkJson: string): Promise<string> {
  return (await sha256Hex(jwkJson)).slice(0, 16);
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
  const credits = usernameCredits(username);
  const idempotencyKey = input.idempotency_key ? String(input.idempotency_key).slice(0, 128) : null;
  if (idempotencyKey) {
    const prior = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? AND idempotency_key = ?")
      .bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (prior) {
      if (String(prior.username) !== username || String(prior.public_key_jwk) !== publicKey) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key already used with different input", 409);
      }
      const view = publicView(prior, origin);
      view.public_key_fingerprint = await fingerprint(publicKey);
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
    await env.DB.prepare(
      `INSERT INTO usernames (username, account_id, public_key_jwk, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, NULL, NULL, 'active', ?, ?, ?, ?)`,
    ).bind(username, auth.accountId, publicKey, credits, idempotencyKey, ts, ts).run();
  } catch (error) {
    await refund(env, auth, credits, `username:${username}`, ts);
    throw new OwnerzError("username_taken", `@${username} was just registered by someone else; credits refunded`, 409);
  }
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  const view = publicView(row!, origin);
  view.public_key_fingerprint = await fingerprint(publicKey);
  const balance = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?").bind(auth.accountId).first<Record<string, number>>();
  return {
    ...view, credits_charged: credits,
    balance_credits: balance ? Number(balance.balance_credits) : null,
    qr_svg: qrSvg(view.profile_url),
    private_key_warning: "Your private key was generated on your device and never sent to Ownerz. Back it up now: losing it loses @"+username+", and anyone holding it controls the name.",
  };
}

export async function listUsernames(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare("SELECT * FROM usernames WHERE account_id = ? ORDER BY created_at DESC LIMIT 20")
    .bind(auth.accountId).all<Record<string, unknown>>();
  const usernames = [];
  for (const row of rows.results) {
    const view = publicView(row, origin);
    view.public_key_fingerprint = await fingerprint(String(row.public_key_jwk));
    usernames.push(view);
  }
  return { usernames };
}

export async function resolveUsername(env: Env, raw: unknown, origin: string) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT * FROM usernames WHERE username = ?").bind(username).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const view = publicView(row, origin);
  view.public_key_fingerprint = await fingerprint(String(row.public_key_jwk));
  return view;
}

export async function usernameChallenge(env: Env, raw: unknown) {
  const username = normalizeUsername(raw);
  const row = await env.DB.prepare("SELECT username FROM usernames WHERE username = ? AND status = 'active'").bind(username).first();
  if (!row) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const challengeId = id("uchal");
  const nonce = randomToken(24);
  const ts = now();
  await env.DB.prepare("INSERT INTO username_challenges (id, username, nonce, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(challengeId, username, nonce, ts + 300, ts).run();
  return {
    username: `@${username}`, challenge_id: challengeId, nonce, expires_at: ts + 300,
    sign_this: `OWNERZ_USERNAME_V1:${username}:${nonce}`,
    algorithm: "ECDSA P-256 with SHA-256, signature base64 (raw r||s)",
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
  const ok = await verifySignature(String(row.public_key_jwk), message, String(input.signature_base64 ?? ""));
  if (!ok) throw new OwnerzError("invalid_signature", "Signature does not match the registered public key", 403);
  await env.DB.prepare("UPDATE username_challenges SET used_at = ? WHERE id = ?").bind(now(), challenge.id).run();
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
  const view = publicView(fresh!, origin);
  view.public_key_fingerprint = await fingerprint(String(fresh!.public_key_jwk));
  return { ...view, ownership_verified: true, profile_updated: updated };
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function usernameProfilePage(view: Awaited<ReturnType<typeof resolveUsername>>): string {
  const body = `<main class="card center">
    <p class="eyebrow">// Ownerz username · private bearer credential</p>
    <h1>${esc(view.username)}</h1>
    ${view.display_name ? `<p class="amount" style="font-size:clamp(18px,4vw,26px)">${esc(String(view.display_name))}</p>` : ""}
    <p class="small">Status: ${esc(String(view.status))} · key fingerprint <code>${esc(String(view.public_key_fingerprint))}</code></p>
    ${view.payout_address ? `<p class="small">Payout address (set by owner): <code>${esc(String(view.payout_address))}</code></p>` : `<p class="small">No payout address published. The owner can add one with a signed update.</p>`}
    <div class="qr">${qrSvg(view.profile_url)}</div>
    <p class="small"><code>${esc(view.profile_url)}</code> <button type="button" class="copy-btn" data-copy="${esc(view.profile_url)}" style="width:auto;margin:0">Copy link</button></p>
    <p class="small">${esc(view.note)}</p>
  </main>`;
  return pageShell(view.username, "/app", body);
}
