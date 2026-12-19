import QRCodeCore from "qrcode/lib/core/qrcode.js";
import { createPrivateTopup, createTopup, id, now } from "./core";
import { formatAtomicAmount, getStrkRateQuote, normalizeStarknetAddressOrNull, normalizeTopupCurrency } from "./payments";
import { verifyTopup } from "./wallet";
import { COPY_SCRIPT, NAVBAR_CSS, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Payment links (Starknet Sepolia only, mainnet disabled).
 *
 * A creator sets an amount and the allowed payment mode: "public",
 * "private" (STRK20), or "both" (payer chooses). The pay page only shows
 * the allowed buttons and intent creation enforces the mode server-side.
 *
 * Money flow, honestly: the payer pays the Ownerz Checkout escrow
 * contract, never the creator's wallet directly. On verified payment the
 * link is marked paid exactly once and the escrow release (the payout)
 * is owed to the creator beneficiary address snapshotted on the intent
 * (operator release, exactly-once on-chain). A payment link is a payout
 * request, not a credit top-up: no Ownerz referenceCents are issued.
 */

export type PaymentLinkMode = "public" | "private" | "both";
export const PAYMENT_LINK_MIN_REFERENCE_CENTS = 100; // USD 1
export const PAYMENT_LINK_MAX_REFERENCE_CENTS = 10_000; // USD 100, anti-abuse cap
export const PAYMENT_LINK_MAX_ACTIVE = 20;
export const PAYMENT_LINK_MIN_TTL_SECONDS = 3600;
export const PAYMENT_LINK_MAX_TTL_SECONDS = 30 * 24 * 3600;

export function normalizePaymentLinkMode(value: unknown): PaymentLinkMode {
  const mode = String(value ?? "both").trim().toLowerCase();
  if (mode !== "public" && mode !== "private" && mode !== "both") {
    throw new OwnerzError("invalid_mode", "mode must be public, private, or both");
  }
  return mode;
}

export function modeAllowed(allowed: PaymentLinkMode, requested: "public" | "private"): boolean {
  return allowed === "both" || allowed === requested;
}

function linkStatus(row: Record<string, unknown>): string {
  if (row.status === "active" && Number(row.expires_at) <= now()) return "expired";
  return String(row.status);
}

function publicLink(row: Record<string, unknown>, origin: string) {
  const beneficiary = String(row.beneficiary_address ?? "");
  return {
    payment_link_id: row.id,
    url: `${origin}/pay/${row.id}`,
    amount_usd: Number(row.credits) / 100,
    amount_atomic: row.amount_atomic ? String(row.amount_atomic) : null,
    amount_display: row.amount_atomic
      ? `${formatAtomicAmount(BigInt(String(row.amount_atomic)), String(row.currency) as "USDC" | "STRK")} ${row.currency}`
      : `$${(Number(row.credits) / 100).toFixed(2)} in ${row.currency}`,
    currency: row.currency,
    allowed_modes: row.allowed_modes,
    note: row.note ?? null,
    status: linkStatus(row),
    // Truncated on the public surface; full address only to the creator.
    recipient: beneficiary ? `${beneficiary.slice(0, 10)}...${beneficiary.slice(-4)}` : null,
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
    paid_at: row.paid_at ? Number(row.paid_at) : null,
    network: "Starknet Sepolia testnet",
    mainnet_enabled: false,
    escrow_note:
      "Payment goes to the Ownerz Checkout escrow contract on Starknet Sepolia, then the payout is released to the creator address. Release is currently operator-executed, not automatic. Mainnet is disabled.",
  };
}

export async function createPaymentLink(
  env: Env,
  auth: AuthContext,
  input: { amount_usd?: unknown; amount_token?: unknown; currency?: unknown; mode?: unknown; note?: unknown; expires_in_seconds?: unknown },
  origin: string,
) {
  let currency: string;
  try { currency = normalizeTopupCurrency(input.currency ?? "USDC"); }
  catch { throw new OwnerzError("invalid_currency", "currency must be USDC or STRK"); }
  // Fixed token amount (e.g. exactly 6 STRK): the payer pays that exact
  // amount; the internal reference value only sizes the USD cap. The
  // payout is the token amount itself, released to the creator address.
  let amountAtomic: bigint | null = null;
  let referenceCents: number;
  if (input.amount_token !== undefined) {
    const amountToken = Number(input.amount_token);
    if (!Number.isFinite(amountToken) || amountToken <= 0) {
      throw new OwnerzError("invalid_amount", "amount_token must be a positive number");
    }
    const decimals = currency === "STRK" ? 18 : 6;
    amountAtomic = BigInt(Math.round(amountToken * 10 ** Math.min(decimals, 6))) * 10n ** BigInt(decimals - Math.min(decimals, 6));
    if (amountAtomic <= 0n) throw new OwnerzError("invalid_amount", "amount_token is too small");
    if (currency === "USDC") {
      referenceCents = Math.round(amountToken * 100);
    } else {
      const rate = await getStrkRateQuote(env);
      referenceCents = Math.max(1, Math.floor(amountToken * rate.rateUsd * 100));
    }
    if (referenceCents > PAYMENT_LINK_MAX_REFERENCE_CENTS) {
      throw new OwnerzError("invalid_amount", `Amount must be at most USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100} reference value`);
    }
  } else {
    referenceCents = Math.round(Number(input.amount_usd) * 100);
    if (!Number.isInteger(referenceCents) || referenceCents < PAYMENT_LINK_MIN_REFERENCE_CENTS || referenceCents > PAYMENT_LINK_MAX_REFERENCE_CENTS) {
      throw new OwnerzError("invalid_amount", `Amount must be between USD ${PAYMENT_LINK_MIN_REFERENCE_CENTS / 100} and USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100}`);
    }
  }
  const mode = normalizePaymentLinkMode(input.mode);
  const note = String(input.note ?? "").trim().slice(0, 140) || null;
  const ttl = input.expires_in_seconds === undefined ? 7 * 24 * 3600 : Number(input.expires_in_seconds);
  if (!Number.isInteger(ttl) || ttl < PAYMENT_LINK_MIN_TTL_SECONDS || ttl > PAYMENT_LINK_MAX_TTL_SECONDS) {
    throw new OwnerzError("invalid_expiry", "expires_in_seconds must be between 3600 and 2592000 (1 hour to 30 days)");
  }
  const beneficiary = normalizeStarknetAddressOrNull(auth.walletAddress);
  if (!beneficiary) throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to create a payment link", 403);
  const active = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM payment_links WHERE creator_account_id = ? AND status = 'active' AND expires_at > ?",
  ).bind(auth.accountId, now()).first<Record<string, number>>();
  if (Number(active?.n ?? 0) >= PAYMENT_LINK_MAX_ACTIVE) {
    throw new OwnerzError("too_many_active_links", `At most ${PAYMENT_LINK_MAX_ACTIVE} active payment links per account`, 429);
  }
  const linkId = id("plink");
  const createdAt = now();
  await env.DB.prepare(
    `INSERT INTO payment_links
       (id, creator_account_id, credits, currency, allowed_modes, note, beneficiary_address, status, expires_at, created_at, amount_atomic)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).bind(linkId, auth.accountId, referenceCents, currency, mode, note, beneficiary, createdAt + ttl, createdAt, amountAtomic?.toString() ?? null).run();
  const row = await getLinkRow(env, linkId);
  return { ...publicLink(row!, origin), qr_svg: qrSvg(`${origin}/pay/${linkId}`) };
}

async function getLinkRow(env: Env, linkId: string) {
  if (!/^plink_[a-f0-9]{32}$/.test(linkId)) return null;
  return env.DB.prepare("SELECT * FROM payment_links WHERE id = ?")
    .bind(linkId).first<Record<string, unknown>>();
}

export async function listPaymentLinks(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    "SELECT * FROM payment_links WHERE creator_account_id = ? ORDER BY created_at DESC LIMIT 50",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const links = [];
  for (const row of rows.results) {
    let release: Record<string, unknown> | null = null;
    if (row.paid_intent_id) {
      const intent = await env.DB.prepare(
        "SELECT beneficiary_address, released_at, release_tx_hash, currency, amount_atomic FROM payment_intents WHERE id = ?",
      ).bind(String(row.paid_intent_id)).first<Record<string, unknown>>();
      if (intent) {
        release = {
          owed_to: intent.beneficiary_address,
          currency: intent.currency,
          amount_atomic: intent.amount_atomic,
          released_at: intent.released_at ? Number(intent.released_at) : null,
          release_tx_hash: intent.release_tx_hash ?? null,
          status: intent.released_at ? "released" : "release_owed_to_creator",
        };
      }
    }
    links.push({ ...publicLink(row, origin), paid_tx_hash: row.paid_tx_hash ?? null, release });
  }
  return { payment_links: links };
}

export async function getPublicPaymentLink(env: Env, linkId: string, origin: string) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  return publicLink(row, origin);
}

/**
 * Create the checkout intent for a payer. The link claims a single active
 * intent slot so two payers cannot both pay the same link; the slot frees
 * when the intent expires unpaid.
 */
export async function createPaymentLinkIntent(
  env: Env,
  linkId: string,
  input: { payer_address?: unknown; mode?: unknown },
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  const status = linkStatus(row);
  if (status !== "active") throw new OwnerzError("payment_link_not_active", `Payment link is ${status}`, status === "expired" ? 410 : 409);
  const requested = String(input.mode ?? "").trim().toLowerCase();
  if (requested !== "public" && requested !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  const allowed = normalizePaymentLinkMode(row.allowed_modes);
  if (!modeAllowed(allowed, requested)) {
    throw new OwnerzError("mode_not_allowed", `This payment link only allows ${allowed} payment`, 403);
  }
  const payerAddress = normalizeStarknetAddressOrNull(String(input.payer_address ?? ""));
  if (!payerAddress) throw new OwnerzError("invalid_payer", "A valid Starknet payer address is required");
  const creator = await env.DB.prepare("SELECT wallet_address FROM accounts WHERE id = ?")
    .bind(String(row.creator_account_id)).first<Record<string, unknown>>();
  const creatorAuth: AuthContext = {
    accountId: String(row.creator_account_id),
    apiKeyId: "payment_link",
    walletAddress: String(creator?.wallet_address ?? row.beneficiary_address),
    scopes: ["topup:create"],
    spendingCapCredits: 0,
  };
  const intentExpiresAt = Math.min(
    Number(row.expires_at),
    now() + (requested === "private" ? 7 * 24 * 3600 : 1800),
  );
  const claim = await env.DB.prepare(
    `UPDATE payment_links SET active_intent_id = 'claiming', active_intent_expires_at = ?
      WHERE id = ? AND status = 'active' AND expires_at > ?
        AND (active_intent_id IS NULL OR active_intent_expires_at IS NULL OR active_intent_expires_at < ?)`,
  ).bind(intentExpiresAt, linkId, now(), now()).run();
  if (!claim.meta.changes) {
    throw new OwnerzError("payment_in_progress", "Another payer already started paying this link. Wait for that attempt to expire, then retry; do not pay twice.", 409);
  }
  try {
    const opts = {
      payerAddress,
      beneficiaryAddress: String(row.beneficiary_address),
      paymentLinkId: linkId,
      expiresAt: intentExpiresAt,
      fixedAmountAtomic: row.amount_atomic ? BigInt(String(row.amount_atomic)) : undefined,
    };
    const intent = requested === "private"
      ? await createPrivateTopup(env, creatorAuth, Number(row.credits), row.currency, opts)
      : await createTopup(env, creatorAuth, Number(row.credits), row.currency, opts);
    await env.DB.prepare("UPDATE payment_links SET active_intent_id = ? WHERE id = ?")
      .bind(String((intent as Record<string, unknown>).intent_id), linkId).run();
    return { payment_link_id: linkId, mode: requested, ...intent };
  } catch (error) {
    await env.DB.prepare(
      "UPDATE payment_links SET active_intent_id = NULL, active_intent_expires_at = NULL WHERE id = ? AND active_intent_id = 'claiming'",
    ).bind(linkId).run().catch(() => undefined);
    throw error;
  }
}

/**
 * Public verify: no creator auth needed. The intent must belong to this
 * link; payer binding comes from the stored intent, never from the client.
 * Marking the link paid exactly once happens in creditTopup, in the
 * same atomic batch. No referenceCents are issued: the payout is the escrow
 * release to the creator address.
 */
export async function verifyPaymentLink(
  env: Env,
  linkId: string,
  input: { intent_id?: unknown; tx_hash?: unknown },
  deps: Parameters<typeof verifyTopup>[5] = {},
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  const intentId = String(input.intent_id ?? "");
  const intent = await env.DB.prepare(
    "SELECT * FROM payment_intents WHERE id = ? AND payment_link_id = ?",
  ).bind(intentId, linkId).first<Record<string, unknown>>();
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found for this link", 404);
  const result = await verifyTopup(
    env,
    String(row.creator_account_id),
    String(intent.payer_address ?? ""),
    intentId,
    String(input.tx_hash ?? ""),
    deps,
  );
  const updated = await getLinkRow(env, linkId);
  const paidIntent = await env.DB.prepare(
    "SELECT released_at, release_tx_hash FROM payment_intents WHERE id = ?",
  ).bind(intentId).first<Record<string, unknown>>();
  return {
    payment_link_id: linkId,
    link_status: updated ? linkStatus(updated) : "paid",
    amount_display: publicLink(row, "").amount_display,
    currency: row.currency,
    payout_owed_to: String(row.beneficiary_address),
    payout_status: paidIntent?.released_at ? "released_to_creator" : "payout_owed_to_creator",
    release_owed_to: String(row.beneficiary_address),
    release_status: paidIntent?.released_at ? "released" : "release_owed_to_creator",
    release_tx_hash: paidIntent?.release_tx_hash ?? null,
    intent_id: result.intent_id,
    tx_hash: result.tx_hash,
    payment_mode: result.payment_mode,
    receipt: result.receipt,
  };
}

export function qrSvg(text: string, size = 220): string {
  const qr = QRCodeCore.create(text, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const margin = 2;
  const dim = count + margin * 2;
  let rects = "";
  for (let y = 0; y < count; y += 1) {
    for (let x = 0; x < count; x += 1) {
      if (qr.modules.data[y * count + x]) rects += `<rect x="${x + margin}" y="${y + margin}" width="1" height="1"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" role="img" aria-label="QR code for this payment link"><rect width="${dim}" height="${dim}" fill="#fff"/><g fill="#0a1030">${rects}</g></svg>`;
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export const PAGE_CSS = `
*{box-sizing:border-box}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef2ff;background:#05081f url("/assets/ownerz_cosmic_background.png") center/cover fixed;min-height:100vh}
.wrap{max-width:880px;margin:0 auto;padding:18px 16px 64px}
.card{margin-top:22px;border:1px solid rgba(143,216,255,.35);border-radius:22px;padding:26px;background:linear-gradient(145deg,rgba(16,24,68,.52),rgba(6,10,34,.42));backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35)}
h1{font-family:Orbitron,Inter,sans-serif;letter-spacing:.04em;margin:6px 0 10px;font-size:clamp(24px,5vw,38px)}
.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#8fd8ff}
.amount{font-size:clamp(30px,7vw,48px);font-weight:800;margin:10px 0}
.small{color:#b8c3e8;line-height:1.55}
button{font:inherit;font-weight:700;border-radius:14px;border:1px solid rgba(143,216,255,.45);background:rgba(56,189,248,.18);color:#fff;padding:14px 18px;cursor:pointer;width:100%;margin-top:12px}
button.secondary{background:rgba(167,139,250,.16)}
button:disabled{opacity:.45;cursor:not-allowed}
button small{display:block;font-weight:500;color:#b8c3e8;margin-top:3px}
input,select{width:100%;font:inherit;padding:12px;border-radius:12px;border:1px solid rgba(143,216,255,.35);background:rgba(6,10,34,.55);color:#fff;margin-top:6px}
label{display:block;margin-top:14px;font-size:13px;color:#b8c3e8}
.status{margin-top:16px;line-height:1.55;overflow-wrap:anywhere}
.qr{background:#fff;border-radius:16px;padding:12px;width:fit-content;margin:16px auto}
.center{text-align:center}
.linkrow{border-top:1px solid rgba(143,216,255,.2);padding:14px 0;overflow-wrap:anywhere}
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&family=Orbitron:wght@600;800&family=IBM+Plex+Mono:wght@500;600&display=swap");
`;

export function pageShell(title: string, active: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${siteHeadHtml({ page: title, noindex: true })}<style>${NAVBAR_CSS}${PAGE_CSS}</style></head>
<body><div class="wrap">${navbarHtml(active)}${body}</div>${COPY_SCRIPT}</body></html>`;
}

export function payPage(link: ReturnType<typeof publicLink>, origin: string): string {
  const allowed = link.allowed_modes as PaymentLinkMode;
  const active = link.status === "active";
  const buttons = !active ? "" : `
    ${modeAllowed(allowed, "public") ? `<button id="payPublic" type="button">Pay ${esc(link.amount_display)} · Public<small>Approve + pay the escrow in one wallet transaction</small></button>` : ""}
    ${modeAllowed(allowed, "private") ? `<button id="payPrivate" class="secondary" type="button">Pay ${esc(link.amount_display)} · Private STRK20<small>Shielded balance to escrow, payer hidden. Needs shielded funds + 2 STRK pool fee</small></button>` : ""}`;
  const body = `<main class="card center">
    <p class="eyebrow">// Payment link · Starknet Sepolia testnet</p>
    <h1>${link.status === "paid" ? "Already paid" : link.status === "expired" ? "Link expired" : "Payment request"}</h1>
    <div class="amount">${esc(link.amount_display)} <span class="small">Sepolia</span></div>
    ${link.note ? `<p>${esc(String(link.note))}</p>` : ""}
    <p class="small">Recipient ${esc(String(link.recipient ?? ""))} · payout to creator address · expires ${new Date(link.expires_at * 1000).toUTCString()}</p>
    <p class="small">${esc(link.escrow_note)}</p>
    ${active ? `<div class="qr">${qrSvg(link.url)}</div>
    <p class="small"><code>${esc(link.url)}</code> <button type="button" class="copy-btn" data-copy="${esc(link.url)}" style="width:auto;margin:0">Copy link</button></p>
    ${buttons}
    <p id="payStatus" class="status" role="status">Connect Ready/Xverse on Starknet Sepolia to pay. No signature is needed to view this page.</p>
    <label style="text-align:left">Already paid? Verify by transaction hash
      <input id="manualTx" placeholder="0x..." autocomplete="off"></label>
    <button id="manualVerify" class="secondary" type="button">Check payment status</button>` : ""}
  </main>
  ${active ? `<script>${PAY_PAGE_JS.replaceAll("__LINK_ID__", String(link.payment_link_id))}</script>` : ""}`;
  return pageShell("Pay", "/pay", body);
}

export function paymentLinksPage(): string {
  const body = `<main class="card">
    <p class="eyebrow">// Payment links · Starknet Sepolia testnet</p>
    <h1>Request a payment</h1>
    <p class="small">Set an amount, choose how the payer can pay, and share the link or QR. Funds go to the Ownerz Checkout escrow first; on verified payment the payout is owed to your wallet address and released from escrow. Release is currently operator-executed, not automatic. Mainnet is disabled.</p>
    <form id="createForm">
      <label>Amount (USD, 1 to 100)<input id="amountUsd" type="number" min="1" max="100" step="0.01" value="5" required></label>
      <label>Currency<select id="currency"><option>USDC</option><option>STRK</option></select></label>
      <label>Payment mode<select id="mode">
        <option value="both">Both — payer chooses public or private</option>
        <option value="public">Public only</option>
        <option value="private">Private STRK20 only</option>
      </select></label>
      <label>Note (optional)<input id="note" maxlength="140" placeholder="What is this payment for?"></label>
      <label>Expires in<select id="ttl"><option value="86400">1 day</option><option value="604800" selected>7 days</option><option value="2592000">30 days</option></select></label>
      <button type="submit">Create payment link</button>
    </form>
    <p id="linksStatus" class="status" role="status">Checking your session...</p>
    <div id="created"></div>
    <h2>Your links</h2><div id="linksList"></div>
  </main><script>${LINKS_PAGE_JS}</script>`;
  return pageShell("Payment links", "/links", body);
}

const LINKS_PAGE_JS = `
const statusEl=document.querySelector("#linksStatus");
async function api(path,options){const r=await fetch(path,{headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...options});const d=await r.json().catch(()=>({}));return{r,d}}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function loadLinks(){
  const {r,d}=await api("/api/payment-links");
  if(r.status===401){statusEl.innerHTML='Connect and verify your wallet on the <a href="/" style="color:#8fd8ff">home page</a> first, then come back. Your session is shared.';return}
  if(!r.ok){statusEl.textContent=d.detail||"Could not load links";return}
  statusEl.textContent="Session active. Create a link or share an existing one.";
  document.querySelector("#linksList").innerHTML=(d.payment_links||[]).slice(0,20).map(l=>
    '<div class="linkrow"><strong>'+esc(l.amount_display)+'</strong> · '+esc(l.allowed_modes)+' · '+esc(l.status)+
    (l.note?' · '+esc(l.note):'')+'<br><code>'+esc(l.url)+'</code> <button type="button" class="copy-btn" data-copy="'+esc(l.url)+'" style="width:auto;margin:0">Copy</button>'+
    (l.release?'<br><span class="small">Release: '+esc(l.release.status)+' to '+esc(l.release.owed_to)+'</span>':'')+'</div>').join("")||'<p class="small">No payment links yet.</p>';
}
document.querySelector("#createForm").addEventListener("submit",async(e)=>{
  e.preventDefault();statusEl.textContent="Creating link...";
  const {r,d}=await api("/api/payment-links",{method:"POST",body:JSON.stringify({
    amount_usd:Number(document.querySelector("#amountUsd").value),
    currency:document.querySelector("#currency").value,
    mode:document.querySelector("#mode").value,
    note:document.querySelector("#note").value,
    expires_in_seconds:Number(document.querySelector("#ttl").value)})});
  if(!r.ok){statusEl.textContent=d.detail||"Could not create link";return}
  document.querySelector("#created").innerHTML='<div class="center"><div class="qr">'+d.qr_svg+'</div><p><code>'+esc(d.url)+'</code></p><button type="button" class="copy-btn" data-copy="'+esc(d.url)+'" style="width:auto">Copy payment link</button></div>';
  statusEl.textContent="Link created. Share it or the QR; the payer chooses from the modes you allowed.";
  loadLinks();
});
loadLinks();
`;

const PAY_PAGE_JS = `
const LINK_ID="__LINK_ID__";
const statusEl=document.querySelector("#payStatus");
let account=null,pending=null;
try{pending=JSON.parse(sessionStorage.getItem("ownerz_pay_"+LINK_ID)||"null")}catch{}
function say(t){statusEl.textContent=t}
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));return{r,d}}
async function connect(){
  if(account?.address)return account;
  say("Detecting wallet...");
  const mod=await import("/assets/wallet.js?v=0.15.2");
  const store=mod.createStore();let wallets=store.getWallets();
  for(let i=0;i<20&&!wallets.length;i++){await new Promise(r=>setTimeout(r,500));store._refreshInjectedWallets?.();wallets=store.getWallets()}
  const wallet=wallets[0];
  if(!wallet)throw new Error("No Starknet wallet detected. Unlock Ready/Xverse, allow this site, then retry.");
  const provider=new mod.RpcProvider({nodeUrl:"https://starknet-sepolia-rpc.publicnode.com"});
  say("Approve the connection in "+(wallet.name||"your wallet")+". This only connects the site.");
  account=await mod.WalletAccountV6.connect(provider,wallet);
  if(!account?.address)throw new Error("Wallet connected without an address.");
  try{
    const request=wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if(request){
      const chainId=await request({type:"wallet_requestChainId"});
      const sepolia="0x534e5f5345504f4c4941";
      if(String(chainId).toLowerCase()!==sepolia&&String(chainId)!=="SN_SEPOLIA"){
        say("Approve switching to Starknet Sepolia...");
        await request({type:"wallet_switchStarknetChain",params:{chainId:sepolia}});
      }
    }
  }catch(e){if(/Sepolia/.test(String(e?.message||e)))throw e}
  say("Connected "+account.address.slice(0,10)+"...");
  return account;
}
async function verifyPolling(intentId,txHash){
  pending={intent_id:intentId,tx_hash:txHash};
  try{sessionStorage.setItem("ownerz_pay_"+LINK_ID,JSON.stringify(pending))}catch{}
  for(let i=0;i<24;i++){
    say("Payment submitted ("+txHash.slice(0,14)+"...). Verifying on-chain. Do not pay again.");
    const {r,d}=await api("/api/pay/"+LINK_ID+"/verify",{intent_id:intentId,tx_hash:txHash});
    if(r.ok){try{sessionStorage.removeItem("ownerz_pay_"+LINK_ID)}catch{}
      document.querySelectorAll("#payPublic,#payPrivate,#manualVerify").forEach(el=>el.hidden=true);
      const manualLabel=document.querySelector("#manualTx")?.closest("label");if(manualLabel)manualLabel.hidden=true;
      say("Paid. Payout of "+d.amount_display+" is owed to the creator address and will be released from escrow. Tx "+txHash);return}
    if(r.status!==409&&r.status!==402){say(d.detail||"Verification failed. Use Check payment status; do not pay again.");return}
    await new Promise(res=>setTimeout(res,5000));
  }
  say("Verification still pending. Use Check payment status; do not pay again.");
}
async function pay(mode){
  try{
    if(pending?.tx_hash){say("A payment is already submitted. Checking it instead of paying again...");await verifyPolling(pending.intent_id,pending.tx_hash);return}
    const acct=await connect();
    say("Creating "+mode+" payment intent...");
    const {r,d:intent}=await api("/api/pay/"+LINK_ID+"/intent",{payer_address:acct.address,mode});
    if(!r.ok)throw new Error(intent.detail||"Could not create payment intent");
    let txHash="";
    if(mode==="public"){
      const amount=BigInt(intent.amount_atomic);
      say("Approve in your wallet: one transaction approves the token and pays the Ownerz escrow.");
      const submitted=await acct.execute([
        {contractAddress:intent.token_address,entrypoint:"approve",calldata:[intent.checkout_contract_address,"0x"+(amount&((1n<<128n)-1n)).toString(16),"0x"+(amount>>128n).toString(16)]},
        {contractAddress:intent.checkout_contract_address,entrypoint:"pay",calldata:intent.checkout_call.calldata}]);
      txHash=submitted.transaction_hash||submitted.transactionHash||"";
    }else{
      if(typeof acct.strk20InvokeTransaction!=="function")throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse and reconnect. No funds were sent.");
      say("Approve the private STRK20 payment in your wallet. Proving can take a while; shielded balance plus 2 STRK pool fee required.");
      try{
        const submitted=await acct.strk20InvokeTransaction(intent.wallet_api_actions);
        txHash=submitted.transaction_hash||submitted.transactionHash||"";
      }catch(e){
        if(!/NOT_REGISTERED|not registered/i.test(String(e?.message||e)))throw e;
        say("Registering in the STRK20 pool first. Approve in your wallet.");
        await acct.strk20InvokeTransaction([{type:"register"}]);
        say("Registered. Approve the private payment now.");
        const submitted=await acct.strk20InvokeTransaction(intent.wallet_api_actions);
        txHash=submitted.transaction_hash||submitted.transactionHash||"";
      }
    }
    if(!txHash)throw new Error("Wallet returned no transaction hash. Check wallet activity; do not pay again until status is clear.");
    await verifyPolling(intent.intent_id,txHash);
  }catch(e){say(String(e?.message||e))}
}
document.querySelector("#payPublic")?.addEventListener("click",()=>pay("public"));
document.querySelector("#payPrivate")?.addEventListener("click",()=>pay("private"));
document.querySelector("#manualVerify")?.addEventListener("click",async()=>{
  const tx=document.querySelector("#manualTx").value.trim();
  if(!pending?.intent_id){say("No payment attempt in this browser session. Pay with a button above, or ask the creator to check link status.");return}
  await verifyPolling(pending.intent_id,tx||pending.tx_hash);
});
if(pending?.tx_hash){say("A payment was already submitted. Verifying automatically; do not pay again.");verifyPolling(pending.intent_id,pending.tx_hash)}
`;
