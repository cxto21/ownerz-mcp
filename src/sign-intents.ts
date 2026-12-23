import { randomToken } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { authNetwork, type Network } from "./network";

/**
 * Non-custodial signing deep links for MCP agents.
 *
 * Only on-chain actions that need the user's own wallet get a sign_url.
 * Session/API-key tools and no-sign tools never do. The URL carries only
 * an unguessable intent id: no secret, signature, viewing key, calldata
 * or amount that the server would trust. Tool/action/network/amount are
 * stored server-side, shown on the sign page, and the target page still
 * re-quotes and re-checks everything before the wallet signs.
 */
export const SIGN_INTENT_TTL_SECONDS = 15 * 60;

export type SignAction =
  | "topup" | "payment_link_pay" | "paid_file_unlock_pay"
  | "soulbound_claim" | "token_gate_clear" | "privacy_bridge"
  | "trade_lock" | "trade_confirm"
  | "marketplace_order_pay" | "marketplace_order_confirm"
  | "marketplace_order_dispute";

const ACTION_TOOL: Record<SignAction, string> = {
  topup: "topup",
  payment_link_pay: "payment_links",
  paid_file_unlock_pay: "paid_file_unlock",
  soulbound_claim: "soulbound_badges",
  token_gate_clear: "private_channels",
  privacy_bridge: "privacy_bridge",
  trade_lock: "trade_room",
  trade_confirm: "trade_room",
  marketplace_order_pay: "paid_file_unlock",
  marketplace_order_confirm: "paid_file_unlock",
  marketplace_order_dispute: "paid_file_unlock",
};

const ID_RE = /^[A-Za-z0-9_-]{6,128}$/;
const now = () => Math.floor(Date.now() / 1000);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface SignIntentInput {
  action: SignAction;
  /** Existing object id for pay/unlock/claim/channel actions. */
  target_id?: string;
  /** Top-up credits (100..100000) or bridge USDC amount label value. */
  amount?: number;
  currency?: "USDC" | "STRK";
  mode?: "public" | "private" | "both";
}

export function validateSignIntentInput(input: Record<string, unknown>): Required<Pick<SignIntentInput, "action">> & SignIntentInput & { targetPath: string; amountLabel: string } {
  const action = String(input.action ?? "") as SignAction;
  if (!(action in ACTION_TOOL)) {
    throw new OwnerzError("invalid_sign_action",
      "sign_url is only for on-chain wallet actions: topup, payment_link_pay, paid_file_unlock_pay, soulbound_claim, token_gate_clear, privacy_bridge, trade_lock, trade_confirm, marketplace_order_pay, marketplace_order_confirm, marketplace_order_dispute. Session/API-key and no-sign tools do not need one.", 400);
  }
  const targetId = input.target_id === undefined ? undefined : String(input.target_id);
  if (["payment_link_pay", "paid_file_unlock_pay", "soulbound_claim", "token_gate_clear", "trade_lock", "trade_confirm", "marketplace_order_pay", "marketplace_order_confirm", "marketplace_order_dispute"].includes(action)
      && (!targetId || !ID_RE.test(targetId))) {
    throw new OwnerzError("invalid_sign_target", "target_id is required and must be an existing Ownerz object id.", 400);
  }
  const amount = input.amount === undefined ? undefined : Number(input.amount);
  if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0 || amount > 100_000)) {
    throw new OwnerzError("invalid_sign_amount", "amount must be a positive bounded number.", 400);
  }
  const currency = input.currency === "STRK" ? "STRK" : "USDC";
  const mode = ["public", "private", "both"].includes(String(input.mode)) ? String(input.mode) as SignIntentInput["mode"] : undefined;
  let targetPath = "/";
  let amountLabel = "Exact amount shown before signing";
  if (action === "topup") {
    const credits = Math.floor(amount ?? 100);
    if (credits < 100 || credits > 100_000) throw new OwnerzError("invalid_sign_amount", "Top-up credits must be 100..100000.", 400);
    targetPath = `/?topup=${credits}#topupCredits`;
    amountLabel = `${credits} credits (exact ${currency} amount quoted before signing)`;
  } else if (action === "payment_link_pay") targetPath = `/pay/${targetId}`;
  else if (action === "paid_file_unlock_pay") targetPath = `/unlock/${targetId}`;
  else if (action === "soulbound_claim") targetPath = `/claim/${targetId}`;
  else if (action === "token_gate_clear") {
    targetPath = `/channel/${targetId}`;
    if (amount) amountLabel = `${amount} ${currency} shielded threshold + shielded pool fee (exact fee shown in the channel before signing)`;
  }
  else if (action === "trade_lock" || action === "trade_confirm") {
    // Trade rooms are a Sepolia-only pilot; createSignIntent rejects
    // mainnet credentials for these actions. target_id is the room id.
    targetPath = `/trade/${targetId}`;
    amountLabel = action === "trade_lock"
      ? "Lock your trade portions on Starknet Sepolia (exact portions and terms hash shown in the room before signing)"
      : "Confirm the locked trade on Starknet Sepolia (exact portions and terms hash shown in the room before signing)";
  }
  else if (action.startsWith("marketplace_order_")) {
    // Marketplace CheckoutV3 orders are a Sepolia-only pilot;
    // createSignIntent rejects mainnet credentials. target_id is the
    // order id; the claim token never travels in this URL.
    targetPath = `/marketplace/orders/${targetId}`;
    amountLabel = action === "marketplace_order_pay"
      ? "Pay your marketplace order into the Sepolia CheckoutV3 escrow (exact amount, 97.9/2.1 split and dispute window shown before signing)"
      : action === "marketplace_order_confirm"
        ? "Confirm delivery of your marketplace order on Starknet Sepolia (waives the remaining dispute window)"
        : "Open a dispute for your marketplace order on Starknet Sepolia before the dispute deadline";
  }
  else if (action === "privacy_bridge") {
    targetPath = `/app?tool=privacy_bridge${amount ? `&amount=${amount}` : ""}`;
    if (amount) amountLabel = `${amount} USDC (exact fees shown before signing)`;
  }
  if (mode && action !== "topup") amountLabel += ` · ${mode}`;
  return { action, target_id: targetId, amount, currency, mode, targetPath, amountLabel };
}

export async function createSignIntent(env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string) {
  const v = validateSignIntentInput(input);
  const network: Network = authNetwork(auth);
  if ((v.action === "trade_lock" || v.action === "trade_confirm")
      && network !== "starknet-sepolia") {
    throw new OwnerzError("trade_room_sepolia_only",
      "Trade rooms run on Starknet Sepolia only in this pilot; no mainnet signing link was created. No funds moved.", 403);
  }
  if (v.action.startsWith("marketplace_order_")
      && network !== "starknet-sepolia") {
    throw new OwnerzError("marketplace_orders_gated",
      "Marketplace orders run on Starknet Sepolia only in this pilot; mainnet marketplace is not promised and no signing link was created. No funds moved.", 403);
  }
  const id = `sign_${randomToken(24)}`;
  const expiresAt = now() + SIGN_INTENT_TTL_SECONDS;
  // Bound live intents per account; prune expired first.
  await env.DB.prepare("DELETE FROM sign_intents WHERE account_id = ? AND expires_at <= ?").bind(auth.accountId, now()).run();
  const inserted = await env.DB.prepare(
    `INSERT INTO sign_intents (id, account_id, tool_id, action, network, amount_label, target_path, status, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?
      WHERE (SELECT COUNT(*) FROM sign_intents WHERE account_id = ? AND status = 'pending' AND expires_at > ?) < 20`,
  ).bind(id, auth.accountId, ACTION_TOOL[v.action], v.action, network, v.amountLabel, v.targetPath, expiresAt, now(), auth.accountId, now()).run();
  if (!inserted.meta.changes) throw new OwnerzError("rate_limited", "Too many pending signing links; wait for one to expire.", 429);
  return {
    sign_intent_id: id,
    sign_url: `${origin}/sign/${id}`,
    action: v.action, tool_id: ACTION_TOOL[v.action], network,
    amount_label: v.amountLabel, status: "pending", expires_at: expiresAt,
    poll: `GET /api/sign-intents/${id} or MCP get_sign_intent_status`,
    custody: "Non-custodial: the user signs in their own wallet. Ownerz never receives a private key, viewing key or signature in this URL.",
    ...(v.action === "token_gate_clear" ? {
      user_next_step: "Also send the user the full private channel link with its #k= fragment, separately. The sign_url cannot carry the channel secret, and the channel page cannot join or show the token gate without it. The sign page asks the user to paste that full link and validates it is this channel before continuing.",
    } : {}),
  };
}

async function loadIntent(env: Env, id: string) {
  if (!/^sign_[A-Za-z0-9_-]{20,64}$/.test(id)) throw new OwnerzError("sign_intent_not_found", "Signing link not found.", 404);
  const row = await env.DB.prepare("SELECT * FROM sign_intents WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("sign_intent_not_found", "Signing link not found.", 404);
  if (row.status === "pending" && Number(row.expires_at) <= now()) {
    await env.DB.prepare("UPDATE sign_intents SET status = 'expired' WHERE id = ? AND status = 'pending'").bind(id).run();
    row.status = "expired";
  }
  return row;
}

export async function getSignIntent(env: Env, auth: AuthContext, id: string, origin: string) {
  const row = await loadIntent(env, id);
  if (String(row.account_id) !== auth.accountId) throw new OwnerzError("sign_intent_not_found", "Signing link not found.", 404);
  return {
    sign_intent_id: id, sign_url: `${origin}/sign/${id}`,
    action: row.action, tool_id: row.tool_id, network: row.network,
    amount_label: row.amount_label, status: row.status,
    expires_at: Number(row.expires_at), completed_at: row.completed_at ?? null,
    result_ref: row.result_ref ?? null,
  };
}

/** One-time completion; replay fails. Caller must be the creating account. */
export async function completeSignIntent(env: Env, auth: AuthContext, id: string, resultRef?: unknown) {
  const row = await loadIntent(env, id);
  if (String(row.account_id) !== auth.accountId) throw new OwnerzError("sign_intent_not_found", "Signing link not found.", 404);
  if (row.status === "expired") throw new OwnerzError("sign_intent_expired", "Signing link expired; ask the agent for a new one. Nothing was signed through this link.", 410);
  const ref = resultRef === undefined ? null : String(resultRef).slice(0, 128);
  if (ref !== null && !/^[A-Za-z0-9x:_-]{1,128}$/.test(ref)) throw new OwnerzError("invalid_result_ref", "result_ref must be a transaction hash or id.", 400);
  const updated = await env.DB.prepare(
    "UPDATE sign_intents SET status = 'completed', completed_at = ?, result_ref = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
  ).bind(now(), ref, id, now()).run();
  if (!updated.meta.changes) throw new OwnerzError("sign_intent_replay", "Signing link was already completed; it cannot be reused.", 409);
  return { sign_intent_id: id, status: "completed", result_ref: ref };
}

export async function signIntentPage(env: Env, id: string): Promise<string> {
  return renderSignIntentPage(await loadIntent(env, id));
}

export function renderSignIntentPage(row: Record<string, unknown>): string {
  const networkLabel = row.network === "starknet-mainnet" ? "Starknet mainnet · real money" : "Starknet Sepolia · testnet";
  const expired = row.status !== "pending";
  const title = expired ? "This signing link is no longer active." : "Sign in your own wallet.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Ownerz - Sign</title>
<style>body{margin:0;background:#02040a;color:#eef3ff;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px;box-sizing:border-box}main{max-width:520px;width:100%;border:1px solid rgba(91,112,168,.35);background:rgba(5,8,18,.92);padding:28px}h1{font-size:28px;margin:0 0 12px}p{color:rgba(210,221,247,.78);line-height:1.55}.row{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid rgba(91,112,168,.25)}a.btn,button.btn{display:block;width:100%;box-sizing:border-box;text-align:center;margin-top:20px;padding:15px;background:#99b0ff;color:#02040a;font-weight:800;text-decoration:none;border:0;font:inherit;cursor:pointer}input{width:100%;box-sizing:border-box;margin-top:12px;padding:14px;background:#0c1220;border:1px solid #5b70a8;color:#eef3ff;font:inherit}.small{font-size:13px}#gateError{color:#ffd98f;min-height:1.2em}</style></head>
<body><script>try{localStorage.setItem("ownerz_network_view",${JSON.stringify(row.network === "starknet-mainnet" ? "mainnet" : "sepolia")})}catch(e){}</script><main><p class="small">OWNERZ · NON-CUSTODIAL</p><h1>${esc(title)}</h1>
<div class="row"><span>Action</span><b>${esc(String(row.action).replaceAll("_", " "))}</b></div>
<div class="row"><span>Network</span><b>${esc(networkLabel)}</b></div>
<div class="row"><span>Amount</span><b>${esc(row.amount_label)}</b></div>
<div class="row"><span>Status</span><b>${esc(row.status)}</b></div>
${expired ? `<p>Ask your agent for a fresh signing link. Nothing was signed through this one.</p>`
  : row.action === "token_gate_clear" ? `<p><b>One more link is needed.</b> This signing link cannot carry the private channel secret. Paste the full channel link your agent sent you, ending in <code>#k=…</code>. It stays in your browser fragment and is never sent to Ownerz.</p>
<p>Inside the channel, tap <b>Clear token gate</b>. Your wallet then asks you to approve mobilising the shielded threshold plus the shielded pool fee; the threshold returns to a shielded note in the same transaction. Public balance does not count.</p>
<label class="small" for="channelLink">Full private channel link</label>
<input id="channelLink" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://ownerz.naiamstudio.com/channel/…#k=…">
<p class="small" id="gateError" role="alert"></p>
<button class="btn" id="openChannel" type="button">Open channel and clear gate</button>
<script>
document.querySelector("#openChannel").addEventListener("click", () => {
  const raw = document.querySelector("#channelLink").value.trim();
  const error = document.querySelector("#gateError");
  let url;
  try { url = new URL(raw); } catch { error.textContent = "Paste the full channel link, including #k= at the end."; return; }
  if (url.origin !== location.origin || url.pathname !== ${JSON.stringify(String(row.target_path))} || !url.hash.startsWith("#k=") || url.hash.length < 8) {
    error.textContent = "That is not the full link for this channel. Ask your agent for the channel link ending in #k=… for this exact channel. Nothing was signed.";
    return;
  }
  error.textContent = "Opening the channel…";
  location.href = url.pathname + url.hash;
});
</script>`
  : `<p>Ownerz never holds your keys. Continue, check network and exact amount, then sign in your wallet.</p><a class="btn" href="${esc(row.target_path)}">Continue to sign</a>`}
</main></body></html>`;
}
