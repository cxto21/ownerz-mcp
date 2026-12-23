// Trade room page: two-sided swap on Starknet Sepolia (testnet only
// pilot, labeled as such on every state). Thin client over the
// canonical backend in src/trade-room.ts:
//
//   POST /api/trade-rooms
//     { title?, expires_in_seconds,
//       sides: { a: { signers: [addr], portions: [portion] },
//                b: { signers: [addr], portions: [portion] } } }
//   GET  /api/trade-rooms/:id
//   POST /api/trade-rooms/:id/portions            (add own portion)
//   PUT  /api/trade-rooms/:id/portions/:portionId (edit own portion)
//   DELETE /api/trade-rooms/:id/portions/:portionId
//   POST /api/trade-rooms/:id/accept  { terms_hash }  (accept = lock)
//   POST /api/trade-rooms/:id/confirm { terms_hash }  (only when locked)
//   POST /api/trade-rooms/:id/cancel  {}
//   GET  /api/trade-rooms/:id/messages?after_id=<id>&limit=50
//   POST /api/trade-rooms/:id/messages { ciphertext, iv, alg, layer }
//   portion = { signer_address, token: "STRK"|"USDC", amount: "1.5",
//               mode: "public"|"private", recipient_address? }
//
// The creator is a signer on side a: the address comes from
// GET /api/session (wallet_address) when a session is available, and
// the backend re-checks it against the credential either way.
// Creating a room requires a counterparty signer on side b and at
// least one portion on each side; there is no anonymous link-join
// seat. Accepting locks the exact terms_hash; confirmation is only
// possible after every signer on both sides locked. Wallet signing
// goes through POST /api/sign-intents (trade_lock / trade_confirm),
// which returns a same-origin /sign/<id> sign_url; Ownerz never
// holds a key and accept/confirm alone settle nothing.
//
// Chat is end-to-end encrypted in this browser with the same
// envelope as private channels: /assets/secret-vault.js exposes
// window.OwnerzChannelPqc (encryptChannelJson / decryptChannelJson),
// PQC ML-KEM-768 wrap + AES-256-GCM by default, key material derived
// from the #k= fragment secret, which never reaches the server.
// Without the fragment secret the chat stays disabled; plaintext is
// never sent as a fallback. Wallet signatures and Starknet itself
// remain classical, and the copy says so.

import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";

export const TRADE_ROOM_CHAT_ALG =
  "ownerz.channel.v3.ml-kem-768+aes-256-gcm+hkdf-sha512";
export const TRADE_ROOM_NETWORK = "starknet-sepolia";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{overflow-x:clip}
body{margin:0;min-height:100vh}
main{max-width:1180px;margin:auto;padding:14px 20px 64px}h1{font-size:clamp(24px,3vw,34px)!important}.lede{margin-bottom:8px}.actions{position:sticky;bottom:12px;z-index:5;background:rgba(2,4,10,.92);padding:10px;border:1px solid rgba(112,145,255,.35)}
.tag{font-family:var(--font-mono);font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0}
h1{font-family:var(--font-display);text-transform:uppercase;font-size:clamp(28px,5vw,42px);line-height:1.08;margin:8px 0 6px}
.lede{color:var(--text-secondary);font-size:16px;line-height:1.55;margin:0 0 14px;max-width:64ch}
.small{font-size:13px;color:var(--text-secondary);line-height:1.6;overflow-wrap:anywhere}
a{color:var(--accent)}
button{font-family:var(--font-mono);text-transform:uppercase;letter-spacing:.13em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:13px 20px;font-weight:700;cursor:pointer;min-height:48px;touch-action:manipulation}
button.secondary{background:transparent;color:var(--text-primary);border:1px solid var(--hairline)}
button.danger{background:transparent;color:var(--error);border:1px solid rgba(255,180,171,.45)}
button:disabled{opacity:.45;cursor:not-allowed}
input,select,textarea{background:rgba(4,7,26,.62);color:var(--text-primary);border:1px solid var(--hairline);border-radius:2px;padding:13px 15px;font-size:16px;min-height:48px;font-family:var(--font-body);width:100%}
input[readonly]{opacity:.75}
label{display:block;font-family:var(--font-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--text-muted);margin:12px 0 6px}
.badge{display:inline-block;border:1px solid rgba(112,145,255,.55);border-radius:2px;padding:3px 9px;font-family:var(--font-mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin:0 6px 6px 0}
.badge.sepolia{border-color:rgba(251,191,36,.65);color:var(--pending);background:rgba(251,191,36,.10)}
.badge.private{border-color:rgba(251,191,36,.65);color:var(--pending)}
.badge.locked{border-color:rgba(46,230,107,.65);color:#c9ffd9;background:rgba(46,230,107,.12)}
.panel{border:1px solid rgba(112,145,255,.32);border-radius:2px;background:linear-gradient(145deg,rgba(5,8,18,.52),rgba(2,4,10,.42));backdrop-filter:blur(16px) saturate(1.45);padding:18px;min-width:0}
.panel h2{font-family:var(--font-display);text-transform:uppercase;font-size:14px;letter-spacing:.05em;margin:0 0 4px}
.lobby{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0}
.room-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin:18px 0 12px}
.room-head .mono{font-family:var(--font-mono);font-size:13px;overflow-wrap:anywhere}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
.side.is-locked{border-color:rgba(46,230,107,.55)}
.side-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
.side-head .who{font-size:13px;color:var(--text-secondary);overflow-wrap:anywhere}
.signers{margin:8px 0 0;padding:0;list-style:none;font-size:13px;color:var(--text-secondary);line-height:1.9;overflow-wrap:anywhere}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:14px 0}
.tile{border:1px solid rgba(112,145,255,.32);border-radius:2px;background:rgba(10,16,48,.4);padding:14px;min-height:112px;display:flex;flex-direction:column;gap:6px;min-width:0}
.tile.private{border-color:rgba(251,191,36,.5)}
.tile b{font-size:17px;line-height:1.3;overflow-wrap:anywhere}
.tile .sub{font-size:12.5px;color:var(--text-secondary);overflow-wrap:anywhere;line-height:1.5}
.tile .rm{margin-top:auto;align-self:flex-start;background:transparent;color:var(--text-muted);border:1px solid var(--hairline);padding:7px 11px;min-height:36px;font-size:10px}
.empty{border:1px dashed rgba(112,145,255,.35);border-radius:2px;padding:18px;color:var(--text-secondary);font-size:14px;text-align:center}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0 12px}
.step{border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:12px 14px;font-size:13px;color:var(--text-secondary);line-height:1.5}
.step b{display:block;font-family:var(--font-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--text-primary);margin-bottom:4px}
.step.done{border-color:rgba(46,230,107,.55)}
.step.done b{color:#c9ffd9}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.actions button{flex:1 1 180px}
.sign-box{margin-top:14px;border:1px solid rgba(46,230,107,.55);border-radius:2px;padding:16px;background:rgba(46,230,107,.07)}
.sign-box a.btn{display:inline-flex;align-items:center;min-height:48px;padding:13px 20px;border-radius:2px;font-family:var(--font-mono);font-size:12px;letter-spacing:.13em;text-transform:uppercase;font-weight:700;text-decoration:none;background:#eef3ff;color:#050812;margin-right:10px}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere;min-height:1.6em}
.status.error{color:var(--error)}
.chat{margin-top:16px}
.chat-log{display:flex;flex-direction:column;gap:8px;max-height:340px;overflow-y:auto;overscroll-behavior:contain;margin:12px 0;padding-right:4px}
.msg{max-width:82%;border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:10px 13px;background:rgba(10,16,48,.4);font-size:14.5px;line-height:1.55;overflow-wrap:anywhere}
.msg.mine{align-self:flex-end;background:rgba(28,44,110,.55);border-color:var(--accent)}
.msg small{display:block;color:var(--text-muted);font-family:var(--font-mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;margin-bottom:3px}
.chat-row{display:flex;gap:10px}.chat-row input{flex:1;min-width:0}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:900px){.sides,.lobby{grid-template-columns:1fr}}
@media(max-width:760px){main{padding:16px 12px 52px}.panel{padding:15px}.steps{grid-template-columns:1fr}.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.msg{max-width:92%}.chat-row{flex-direction:column}.chat-row button{width:100%}}
`;

// One portion fieldset (token + amount + rail + optional recipient),
// reused for side a, side b and add/edit-own-portion.
function portionFields(prefix: string, heading: string): string {
  return `
  <fieldset style="border:1px solid rgba(112,145,255,.25);border-radius:2px;padding:6px 14px 16px;margin:14px 0 0">
    <legend class="small" style="padding:0 6px">${esc(heading)}</legend>
    <div class="row2">
      <div><label for="${prefix}Token">Token</label>
        <select id="${prefix}Token"><option>STRK</option><option>USDC</option></select></div>
      <div><label for="${prefix}Amount">Amount</label>
        <input id="${prefix}Amount" type="text" inputmode="decimal" autocomplete="off" placeholder="10"></div>
    </div>
    <label for="${prefix}Mode">Rail</label>
    <select id="${prefix}Mode" data-portion-mode="${prefix}">
      <option value="public">Public escrow</option>
      <option value="private">Private (shielded STRK20)</option>
    </select>
    <label for="${prefix}Recipient">Recipient address (optional)</label>
    <input id="${prefix}Recipient" type="text" autocomplete="off" spellcheck="false" placeholder="Defaults to the first signer on the other side">
    <p class="small" data-portion-note="${prefix}" hidden>Private portions lock shielded (STRK20): shielded balance plus the pool fee, shown exactly before signing. Public portions lock in escrow onchain in the open.</p>
  </fieldset>`;
}

export function tradeRoomPage(origin: string, roomId = ""): string {
  const id = /^trade_[A-Za-z0-9_-]{16,64}$/.test(roomId) ? roomId : "";
  const path = id ? `/trade/${id}` : "/trade";
  const body = `
<section>
  <p class="tag">// Trade room</p>
  <h1>Swap, locked both sides.</h1>
  <p class="lede">Two sides, each with its own signers and portions. Accept locks the exact terms; Confirm only opens after every signer on both sides locked. Signing happens in your own wallet.</p>
  <div>
    <span class="badge sepolia">Sepolia testnet</span>
    <span class="badge">PQC · ML-KEM-768 chat</span>
    <span class="badge">Sign in your wallet</span>
  </div>
  <p class="small" id="demoNote" hidden><b>Preview data.</b> This is a local demo room on Sepolia labels only: nothing is sent, signed or settled.</p>
  <p class="small" id="sessionNote">Checking your session wallet…</p>
  <p class="status" id="tradeStatus" role="status" aria-live="polite"></p>
</section>

<div class="lobby" id="lobby">
  <section class="panel" aria-label="Create a trade room">
    <h2>Create a room</h2>
    <p class="small">Sepolia testnet. You are side A; name the counterparty signer for side B. Both sides need at least one portion. You get a room link; its #k= secret carries the chat key and never reaches the server.</p>
    <form id="createForm">
      <label for="roomTitle">Title (optional)</label>
      <input id="roomTitle" type="text" maxlength="80" autocomplete="off" placeholder="Sepolia swap">
      <label for="ownWallet">Your wallet (side A signer)</label>
      <input id="ownWallet" type="text" autocomplete="off" spellcheck="false" placeholder="Connect your wallet above, or paste 0x…">
      <label for="cpWallet">Counterparty wallet (side B signer)</label>
      <input id="cpWallet" type="text" autocomplete="off" spellcheck="false" placeholder="0x…">
      <label for="expiry">Room expires</label>
      <select id="expiry">
        <option value="3600">1 hour</option>
        <option value="86400" selected>24 hours</option>
        <option value="604800">7 days</option>
      </select>
      ${portionFields("createA", "Side A portion (you)")}
      ${portionFields("createB", "Side B portion (counterparty)")}
      <p style="margin:16px 0 0"><button type="submit" id="createBtn" style="width:100%">Create trade room</button></p>
    </form>
  </section>

  <section class="panel" aria-label="Open a trade room">
    <h2>Open a room</h2>
    <p class="small">Paste the full room link (with its #k= secret) so the encrypted chat can open. Only the listed signers can open a room; connect the signer wallet first. The secret stays in this browser.</p>
    <form id="joinForm">
      <label for="joinLink">Room link or room id</label>
      <input id="joinLink" type="text" autocomplete="off" spellcheck="false" placeholder="https://ownerz.naiamstudio.com/trade/trade_…#k=…">
      <p class="small" id="joinKeyNote" hidden>Chat key detected in this link. It will not be sent to the server.</p>
      <p style="margin:16px 0 0"><button type="submit" id="joinBtn" style="width:100%">Open trade room</button></p>
    </form>
  </section>
</div>

<section id="room" hidden aria-label="Trade room">
  <div class="room-head">
    <div>
      <span class="badge sepolia">Sepolia testnet</span>
      <span class="badge" id="roomState">Open</span>
      <div class="mono" id="roomIdLine"></div>
      <p class="small" id="roomExpiry" style="margin:4px 0 0"></p>
      <p class="small" id="roomTerms" style="margin:4px 0 0"></p>
    </div>
    <div class="actions" style="flex:none">
      <button type="button" class="secondary" id="copyJoin">Copy room link</button>
      <button type="button" class="danger" id="cancelRoom">Cancel room</button>
    </div>
  </div>

  <div class="sides">
    <section class="panel side" id="sideA" aria-label="Side A">
      <div class="side-head"><h2 id="sideATitle">Side A</h2><span class="badge" id="sideABadge">Open</span></div>
      <ul class="signers" id="sideASigners"></ul>
      <div class="tiles" id="sideATiles"></div>
    </section>
    <section class="panel side" id="sideB" aria-label="Side B">
      <div class="side-head"><h2 id="sideBTitle">Side B</h2><span class="badge" id="sideBBadge">Open</span></div>
      <ul class="signers" id="sideBSigners"></ul>
      <div class="tiles" id="sideBTiles"></div>
    </section>
  </div>

  <form id="addPortionForm" class="panel" style="margin-top:16px">
    <h2 id="addPortionTitle">Add a portion (your side)</h2>
    <p class="small">Portions are editable only while the room is open. Any edit bumps the terms version, rehashes the terms and clears every acceptance, so nobody locks stale terms.</p>
    ${portionFields("add", "Your portion")}
    <p style="margin:14px 0 0"><button type="submit" class="secondary" id="addPortionBtn" style="width:100%">Add portion</button></p>
  </form>

  <div class="steps" aria-label="Trade steps">
    <div class="step" id="stepLock"><b>1 · Accept = lock</b>Every signer accepts the exact terms hash. That locks their portions.</div>
    <div class="step" id="stepLocked"><b>2 · Both sides locked</b>When all signers locked, the room is locked and terms are immutable.</div>
    <div class="step" id="stepConfirm"><b>3 · Confirm</b>Every signer confirms after lock, then signs in their own wallet. Nothing settles on confirm alone.</div>
  </div>

  <div class="actions">
    <button type="button" id="acceptBtn" disabled>Accept trade (lock)</button>
    <button type="button" id="confirmBtn" disabled>Confirm trade</button>
  </div>
  <div class="sign-box" id="signBox" hidden>
    <p class="small" style="margin-top:0"><b>Your signing link is ready.</b> It carries no secret and no amount the server trusts: the sign page shows the exact action on Sepolia before your wallet signs. Accept/confirm records alone settle nothing; settlement needs the verified on-chain lock and operator release.</p>
    <a class="btn" id="signLink" href="#" rel="noopener">Open signing link</a>
    <button type="button" class="secondary" id="copySign">Copy link</button>
  </div>

  <section class="panel chat" aria-label="Encrypted trade chat">
    <div class="side-head"><h2>Trade chat</h2><span class="badge" id="chatBadge">PQC · ML-KEM-768</span></div>
    <p class="small" id="chatNote">End-to-end encrypted in this browser (ML-KEM-768 wrap + AES-256-GCM) with the #k= secret from the room link. Ownerz stores ciphertext only. Wallet signatures and Starknet remain classical.</p>
    <div class="chat-log" id="chatLog" aria-live="polite"></div>
    <form class="chat-row" id="chatForm">
      <input id="chatInput" type="text" maxlength="2000" autocomplete="off" placeholder="Message the other side…" aria-label="Chat message">
      <button type="submit" id="chatSend">Send</button>
    </form>
  </section>
</section>
<script>
(function () {
  "use strict";
  var ALG = ${JSON.stringify(TRADE_ROOM_CHAT_ALG)};
  var MAX_TILES = 10, MAX_MSGS = 100;
  var $ = function (s) { return document.querySelector(s); };
  var demo = new URLSearchParams(location.search).get("demo") === "1";
  var roomId = ${JSON.stringify(id)} || (location.pathname.match(/^\\/trade\\/(trade_[A-Za-z0-9_-]{16,64})/) || [])[1] || "";
  var secret = (location.hash.match(/#k=([A-Za-z0-9_-]{16,128})/) || [])[1] || "";
  var room = null, busy = false, lastMsgId = "", seenMsg = {}, pollTimer = null;
  var sessionWallet = "", sessionNetwork = "", editingId = "";

  function setStatus(text, isError) {
    var el = $("#tradeStatus");
    el.textContent = text || "";
    el.className = "status" + (isError ? " error" : "");
  }
  function normAddr(a) {
    a = String(a || "").trim().toLowerCase();
    if (!/^0x[0-9a-f]{1,64}$/.test(a)) return "";
    return "0x" + a.slice(2).padStart(64, "0");
  }
  function shortAddr(a) {
    a = String(a || "");
    return a.length > 14 ? a.slice(0, 8) + "…" + a.slice(-6) : a;
  }
  async function api(path, opts) {
    var res = await fetch(path, Object.assign(
      { credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json", "x-ownerz-csrf": "1" } }, opts || {}));
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.detail || data.title || ("Request failed (" + res.status + "). Nothing was signed."));
    return data;
  }
  // Session wallet (side A signer on create; identifies my side in a
  // room). Absent session is fine here: the backend still enforces
  // the credential, the form just cannot prefill.
  async function loadSession() {
    if (demo) { $("#sessionNote").textContent = "Preview mode: no session, no network."; return; }
    try {
      var d = await api("/api/session");
      if (d && d.authenticated && d.wallet_address) {
        sessionWallet = normAddr(d.wallet_address);
        sessionNetwork = String(d.network || "");
        var own = $("#ownWallet");
        own.value = sessionWallet; own.readOnly = true;
        $("#sessionNote").textContent = sessionNetwork === "starknet-mainnet"
          ? "Session wallet " + shortAddr(sessionWallet) + " is on mainnet. Trade rooms are Sepolia only in this pilot: switch to a Sepolia credential before creating or acting."
          : "Session wallet " + shortAddr(sessionWallet) + " (Starknet Sepolia) will sign as side A.";
        return;
      }
    } catch (e) { /* fall through to the connect note */ }
    $("#sessionNote").textContent =
      "No session wallet yet. Connect your Starknet Sepolia wallet with the wallet button above, then reload; creating or opening a room needs a listed signer wallet.";
  }
  function mySide() {
    if (!room || !sessionWallet) return "";
    var mine = (room.signers || []).filter(function (s) {
      return normAddr(s.signer_address) === sessionWallet;
    })[0];
    return mine ? mine.side : "";
  }
  function mySigner() {
    if (!room || !sessionWallet) return null;
    return (room.signers || []).filter(function (s) {
      return normAddr(s.signer_address) === sessionWallet;
    })[0] || null;
  }
  // Signing links are same-origin only; anything else is refused so a
  // tampered response can never send the wallet to a lookalike page.
  function safeSignUrl(url) {
    try {
      var u = new URL(String(url || ""), location.origin);
      return u.origin === location.origin && u.pathname.indexOf("/sign/") === 0 ? u.toString() : "";
    } catch (e) { return ""; }
  }
  var signUrl = "";
  async function requestSignUrl(action) {
    if (demo) { signUrl = "/sign/demo-preview"; render(); return; }
    var data = await api("/api/sign-intents", {
      method: "POST",
      body: JSON.stringify({ action: action, target_id: roomId })
    });
    signUrl = safeSignUrl(data.sign_url);
    if (!signUrl) throw new Error("The server did not return a valid signing link.");
    render();
  }
  function renderTiles(el, portions, side) {
    el.innerHTML = "";
    var list = portions.filter(function (p) { return p.side === side; }).slice(0, MAX_TILES);
    if (!list.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No portions yet.";
      el.appendChild(empty);
      return;
    }
    list.forEach(function (p) {
      var tile = document.createElement("article");
      tile.className = "tile" + (p.mode === "private" ? " private" : "");
      var badge = document.createElement("span");
      badge.className = "badge" + (p.mode === "private" ? " private" : "");
      badge.textContent = p.mode === "private" ? "Private · STRK20" : "Public · escrow";
      var title = document.createElement("b");
      title.textContent = String(p.amount) + " " + String(p.token);
      var sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent = "Signer " + shortAddr(p.signer_address)
        + " → recipient " + shortAddr(p.recipient_address);
      tile.append(badge, title, sub);
      var mine = sessionWallet && normAddr(p.signer_address) === sessionWallet;
      if (mine && room.status === "open" && !busy) {
        var edit = document.createElement("button");
        edit.type = "button"; edit.className = "rm"; edit.textContent = "Edit";
        edit.addEventListener("click", function () { startEdit(p); });
        var rm = document.createElement("button");
        rm.type = "button"; rm.className = "rm"; rm.textContent = "Remove";
        rm.setAttribute("aria-label", "Remove " + title.textContent);
        rm.addEventListener("click", function () { removePortion(p.portion_id); });
        tile.append(edit, rm);
      }
      el.appendChild(tile);
    });
  }
  function renderSigners(el, side) {
    el.innerHTML = "";
    (room.signers || []).filter(function (s) { return s.side === side; })
      .forEach(function (s) {
        var li = document.createElement("li");
        var state = s.confirmed_at ? "confirmed" : s.locked ? "locked"
          : s.cancel_requested_at ? "cancel requested" : "not locked";
        li.textContent = shortAddr(s.signer_address)
          + (sessionWallet && normAddr(s.signer_address) === sessionWallet ? " (you)" : "")
          + " · " + state;
        el.appendChild(li);
      });
  }
  function sideBadge(el, side) {
    var s = (room.sides || {})[side] || { signers: 0, locked: 0, confirmed: 0 };
    el.textContent = s.signers && s.confirmed === s.signers ? "Confirmed"
      : s.signers && s.locked === s.signers ? "Locked"
      : s.locked ? "Locked " + s.locked + "/" + s.signers : "Open";
    el.className = "badge" + (s.signers && s.locked === s.signers ? " locked" : "");
    return s;
  }
  function render() {
    if (!room) return;
    $("#lobby").hidden = true;
    $("#room").hidden = false;
    $("#roomIdLine").textContent = "Room " + room.trade_room_id + " · Starknet Sepolia";
    $("#roomState").textContent = String(room.status).replace(/_/g, " ");
    $("#roomExpiry").textContent = room.expires_at
      ? "Expires " + new Date(room.expires_at * 1000).toLocaleString()
        + ". Expired rooms settle nothing; lock intents go refund-pending."
      : "";
    $("#roomTerms").textContent = "Terms v" + room.terms_version
      + " · hash " + String(room.terms_hash || "").slice(0, 16) + "…"
      + " · settlement: " + String(room.settlement_status || "").replace(/_/g, " ");
    var mine = mySide();
    $("#sideATitle").textContent = "Side A" + (mine === "a" ? " (you)" : "");
    $("#sideBTitle").textContent = "Side B" + (mine === "b" ? " (you)" : "");
    var a = sideBadge($("#sideABadge"), "a");
    var b = sideBadge($("#sideBBadge"), "b");
    $("#sideA").classList.toggle("is-locked", a.signers > 0 && a.locked === a.signers);
    $("#sideB").classList.toggle("is-locked", b.signers > 0 && b.locked === b.signers);
    renderSigners($("#sideASigners"), "a");
    renderSigners($("#sideBSigners"), "b");
    renderTiles($("#sideATiles"), room.portions || [], "a");
    renderTiles($("#sideBTiles"), room.portions || [], "b");
    var me = mySigner();
    var open = room.status === "open", locked = room.status === "locked";
    $("#addPortionForm").hidden = !open;
    $("#addPortionBtn").disabled = busy || !open || !me;
    $("#addPortionBtn").textContent = editingId ? "Save portion" : "Add portion";
    $("#stepLock").className = "step" + (me && me.locked ? " done" : "");
    $("#stepLocked").className = "step" + (locked || room.status === "confirmed" ? " done" : "");
    $("#stepConfirm").className = "step" + (room.status === "confirmed" ? " done" : "");
    var acceptBtn = $("#acceptBtn");
    acceptBtn.textContent = me && me.locked ? "Locked ✓" : "Accept trade (lock)";
    acceptBtn.disabled = busy || !open || !me || Boolean(me && me.locked);
    var confirmBtn = $("#confirmBtn");
    confirmBtn.textContent = me && me.confirmed_at ? "Confirmed ✓" : "Confirm trade";
    // Confirm only after locked: the backend rejects it earlier too.
    confirmBtn.disabled = busy || !locked || !me || Boolean(me && me.confirmed_at);
    $("#cancelRoom").disabled = busy
      || ["cancelled", "expired", "confirmed"].indexOf(room.status) >= 0;
    var sign = safeSignUrl(signUrl);
    $("#signBox").hidden = !sign;
    if (sign) $("#signLink").href = sign;
    var chatReady = demo || Boolean(secret);
    $("#chatInput").disabled = !chatReady;
    $("#chatSend").disabled = !chatReady || busy;
    if (!chatReady) $("#chatNote").textContent =
      "Chat needs the full room link with its #k= secret. Open that link to read and send encrypted messages; plaintext is never sent instead.";
  }
  async function act(label, fn) {
    if (busy) return;
    busy = true; render();
    try { await fn(); }
    catch (e) { setStatus(label + " failed: " + (e && e.message || e), true); }
    busy = false; render();
  }
  async function refresh() {
    if (demo || !roomId) return;
    room = await api("/api/trade-rooms/" + encodeURIComponent(roomId));
    render();
  }
  function startPolling() {
    if (demo || pollTimer) return;
    pollTimer = setInterval(function () {
      if (document.hidden || busy) return;
      refresh().then(pollMessages).catch(function () {});
    }, 6000);
  }
  function startEdit(p) {
    editingId = p.portion_id;
    $("#addToken").value = p.token;
    $("#addAmount").value = p.amount;
    $("#addMode").value = p.mode;
    $("#addRecipient").value = p.recipient_address || "";
    $("#addPortionTitle").textContent = "Edit your portion";
    render();
    $("#addPortionForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  async function removePortion(portionId) {
    await act("Remove portion", async function () {
      if (demo) {
        room.portions = room.portions.filter(function (p) { return p.portion_id !== portionId; });
        return;
      }
      room = await api("/api/trade-rooms/" + encodeURIComponent(roomId)
        + "/portions/" + encodeURIComponent(portionId), { method: "DELETE" });
      setStatus("Portion removed. Terms rehashed; every acceptance was cleared.");
    });
  }

  function wirePortionFields(prefix) {
    var mode = document.querySelector('[data-portion-mode="' + prefix + '"]');
    if (!mode) return;
    function sync() {
      var note = document.querySelector('[data-portion-note="' + prefix + '"]');
      if (note) note.hidden = mode.value !== "private";
    }
    mode.addEventListener("change", sync);
    sync();
  }
  ["createA", "createB", "add"].forEach(wirePortionFields);
  function readPortion(prefix, signer) {
    var amount = $("#" + prefix + "Amount").value.trim();
    if (!/^\\d+(\\.\\d+)?$/.test(amount) || Number(amount) <= 0) {
      throw new Error("Enter a positive amount for the " + prefix + " portion.");
    }
    var portion = {
      signer_address: signer,
      token: $("#" + prefix + "Token").value,
      amount: amount,
      mode: $("#" + prefix + "Mode").value
    };
    var recipient = $("#" + prefix + "Recipient").value.trim();
    if (recipient) {
      if (!normAddr(recipient)) throw new Error("Recipient must be a Starknet address (0x…).");
      portion.recipient_address = normAddr(recipient);
    }
    return portion;
  }

  $("#joinLink").addEventListener("input", function () {
    $("#joinKeyNote").hidden = $("#joinLink").value.indexOf("#k=") < 0;
  });
  function newSecret() {
    var bytes = crypto.getRandomValues(new Uint8Array(24));
    return btoa(String.fromCharCode.apply(null, bytes)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  }
  function openRoom(id, key) {
    roomId = id;
    if (key) secret = key;
    try { history.replaceState(null, "", "/trade/" + id + (secret ? "#k=" + secret : "")); } catch (e) {}
    return refresh().then(function () { startPolling(); return pollMessages(); });
  }

  $("#createForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    act("Create room", async function () {
      if (demo) throw new Error("Preview mode: room creation is disabled.");
      var own = normAddr($("#ownWallet").value) || sessionWallet;
      if (!own) throw new Error("Connect your Sepolia wallet first: the creator must be the side A signer.");
      var counterparty = normAddr($("#cpWallet").value);
      if (!counterparty) throw new Error("Enter the counterparty signer wallet for side B (0x…).");
      if (counterparty === own) throw new Error("Side A and side B signers must be different wallets.");
      var payload = {
        title: $("#roomTitle").value.trim().slice(0, 80) || undefined,
        network: "starknet-sepolia",
        expires_in_seconds: Number($("#expiry").value),
        sides: {
          a: { signers: [own], portions: [readPortion("createA", own)] },
          b: { signers: [counterparty], portions: [readPortion("createB", counterparty)] }
        }
      };
      room = await api("/api/trade-rooms", { method: "POST", body: JSON.stringify(payload) });
      if (!room.trade_room_id) throw new Error("The server did not return a room id.");
      await openRoom(room.trade_room_id, newSecret());
      setStatus("Room created on Sepolia. Copy the room link and send it to the counterparty signer; keep the #k= part intact for chat.");
    });
  });

  $("#joinForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    act("Open room", async function () {
      var value = $("#joinLink").value.trim();
      var id = value, key = "";
      try {
        var url = new URL(value);
        if (url.origin !== location.origin) throw new Error("That link is not an Ownerz trade link.");
        id = (url.pathname.match(/^\\/trade\\/(trade_[A-Za-z0-9_-]{16,64})/) || [])[1] || "";
        key = (url.hash.match(/#k=([A-Za-z0-9_-]{16,128})/) || [])[1] || "";
      } catch (e) {
        if (e && /not an Ownerz/.test(e.message)) throw e;
        id = value;
      }
      if (!/^trade_[A-Za-z0-9_-]{16,64}$/.test(id)) throw new Error("Paste the full room link or a trade_… room id.");
      if (demo) throw new Error("Preview mode: opening rooms is disabled.");
      await openRoom(id, key);
      setStatus(key ? "Room open. Encrypted chat is open."
        : "Room open. Chat stays off until you open the full link with its #k= secret.");
    });
  });

  $("#addPortionForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    act(editingId ? "Save portion" : "Add portion", async function () {
      if (!sessionWallet) throw new Error("Connect your signer wallet first.");
      var portion = readPortion("add", sessionWallet);
      if (demo) {
        if (editingId) {
          room.portions = room.portions.map(function (p) {
            return p.portion_id === editingId
              ? Object.assign({}, p, portion, { portion_id: p.portion_id, side: p.side }) : p;
          });
        } else {
          room.portions.push(Object.assign({}, portion, {
            portion_id: "portion_demo" + room.portions.length, side: mySide() || "a",
            recipient_address: portion.recipient_address || sessionWallet
          }));
        }
        editingId = "";
        return;
      }
      var base = "/api/trade-rooms/" + encodeURIComponent(roomId) + "/portions";
      room = editingId
        ? await api(base + "/" + encodeURIComponent(editingId),
            { method: "PUT", body: JSON.stringify(portion) })
        : await api(base, { method: "POST", body: JSON.stringify(portion) });
      editingId = "";
      $("#addPortionTitle").textContent = "Add a portion (your side)";
      setStatus("Portion saved. Terms rehashed; every acceptance was cleared, so all signers accept the new terms.");
    });
  });

  $("#acceptBtn").addEventListener("click", function () {
    act("Accept trade", async function () {
      if (demo) {
        var me = mySigner(); if (me) { me.locked = true; }
        room.sides.a.locked = 1;
        if (room.sides.b.locked === room.sides.b.signers) room.status = "locked";
        await requestSignUrl("trade_lock");
        setStatus("Preview only: in a live room Accept locks the terms hash and returns your Sepolia signing link.");
        return;
      }
      room = await api("/api/trade-rooms/" + encodeURIComponent(roomId) + "/accept",
        { method: "POST", body: JSON.stringify({ terms_hash: room.terms_hash }) });
      try { await requestSignUrl("trade_lock"); }
      catch (e) { setStatus("Locked. Signing link failed: " + (e && e.message || e), true); return; }
      setStatus(room.status === "locked"
        ? "Both sides locked. Confirm trade is now open; sign the lock in your wallet."
        : "Your portions are locked. Waiting for every other signer to accept the same terms hash.");
    });
  });
  $("#confirmBtn").addEventListener("click", function () {
    act("Confirm trade", async function () {
      if (demo) {
        var me = mySigner(); if (me) me.confirmed_at = Math.floor(Date.now() / 1000);
        room.sides.a.confirmed = 1;
        await requestSignUrl("trade_confirm");
        setStatus("Preview only: in a live room Confirm runs after lock and returns your Sepolia signing link.");
        return;
      }
      room = await api("/api/trade-rooms/" + encodeURIComponent(roomId) + "/confirm",
        { method: "POST", body: JSON.stringify({ terms_hash: room.terms_hash }) });
      try { await requestSignUrl("trade_confirm"); }
      catch (e) { setStatus("Confirmed. Signing link failed: " + (e && e.message || e), true); return; }
      setStatus(room.status === "confirmed"
        ? "Every signer confirmed. Intents are release-pending; nothing is settled until the verified on-chain lock is released."
        : "Confirmed. Waiting for every other signer to confirm.");
    });
  });
  $("#cancelRoom").addEventListener("click", function () {
    if (!confirm("Cancel this trade room? While open this is unilateral; while locked it records your cancel request and cancels only when every signer asked. Nothing settles.")) return;
    act("Cancel room", async function () {
      if (!demo) {
        room = await api("/api/trade-rooms/" + encodeURIComponent(roomId) + "/cancel",
          { method: "POST", body: "{}" });
      } else { room.status = "cancelled"; }
      setStatus(room.status === "cancelled"
        ? "Room cancelled. Nothing was signed or settled."
        : "Cancel requested. The room cancels when every signer has requested it.");
    });
  });
  function copyText(text, label) {
    if (!text) { setStatus(label + " is not available yet.", true); return; }
    navigator.clipboard.writeText(text)
      .then(function () { setStatus(label + " copied."); })
      .catch(function () { setStatus("Copy failed; long-press the link instead.", true); });
  }
  $("#copyJoin").addEventListener("click", function () {
    var link = location.origin + "/trade/" + roomId;
    if (secret) link += "#k=" + secret;
    copyText(link, "Room link");
  });
  $("#copySign").addEventListener("click", function () { copyText(safeSignUrl(signUrl), "Signing link"); });

  // E2E chat via the shared channel envelope: lazy-load
  // /assets/secret-vault.js, use window.OwnerzChannelPqc with the
  // fragment secret and this room id, PQC policy only (no downgrade).
  var channelPqc = null, channelPqcLoading = null;
  function loadChannelPqc() {
    if (channelPqc) return Promise.resolve(channelPqc);
    if (!channelPqcLoading) channelPqcLoading = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "/assets/secret-vault.js"; script.async = true;
      script.onload = function () {
        var apiCrypto = window.OwnerzChannelPqc || window.OwnerzChannelCrypto;
        apiCrypto ? resolve(apiCrypto) : reject(new Error("PQC module unavailable; message not sent, no downgrade"));
      };
      script.onerror = function () { reject(new Error("PQC module failed to load; message not sent, no downgrade")); };
      document.head.appendChild(script);
    });
    return channelPqcLoading.then(function (loaded) { channelPqc = loaded; return loaded; });
  }
  function appendMsg(text, mine, when, badge) {
    var log = $("#chatLog");
    var el = document.createElement("div");
    el.className = "msg" + (mine ? " mine" : "");
    var head = document.createElement("small");
    head.textContent = (mine ? "You" : "Counterparty")
      + (badge ? " · " + badge : "")
      + (when ? " · " + new Date(when * 1000).toLocaleTimeString() : "");
    el.append(head, document.createTextNode(String(text).slice(0, 2000)));
    log.appendChild(el);
    while (log.children.length > MAX_MSGS) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
  }
  async function pollMessages() {
    if (demo || !roomId || !secret) return;
    var data = await api("/api/trade-rooms/" + encodeURIComponent(roomId) + "/messages?limit=50"
      + (lastMsgId ? "&after_id=" + encodeURIComponent(lastMsgId) : ""));
    var list = Array.isArray(data.messages) ? data.messages.slice(-MAX_MSGS) : [];
    if (!list.length) return;
    var pqc = await loadChannelPqc();
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || seenMsg[m.message_id]) continue;
      seenMsg[m.message_id] = true;
      lastMsgId = String(m.message_id || lastMsgId);
      if (m.alg !== ALG) continue; // unknown alg: fail closed, never guess
      try {
        var plain = await pqc.decryptChannelJson(m.ciphertext, secret, roomId);
        if (plain && typeof plain.text === "string") {
          appendMsg(plain.text,
            sessionWallet && normAddr(m.sender_address) === sessionWallet,
            Number(m.created_at) || 0, m.badge || "");
        }
      } catch (e) { /* undecryptable with this secret: skip, show nothing */ }
    }
  }
  $("#chatForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var text = $("#chatInput").value.trim().slice(0, 2000);
    if (!text) return;
    act("Send message", async function () {
      if (demo) { appendMsg(text, true, Math.floor(Date.now() / 1000), "PQC · ML-KEM-768"); $("#chatInput").value = ""; return; }
      if (!secret) throw new Error("Chat needs the #k= secret from the room link.");
      var pqc = await loadChannelPqc();
      var sealed = await pqc.encryptChannelJson(
        { text: text, ts: Date.now() }, secret, roomId, "pqc");
      if (sealed.alg !== ALG || sealed.layer !== "pqc") {
        throw new Error("Chat envelope is not the PQC ML-KEM layer; message not sent, no downgrade.");
      }
      $("#chatBadge").textContent = pqc.channelCryptoBadge(sealed.layer);
      await api("/api/trade-rooms/" + encodeURIComponent(roomId) + "/messages",
        { method: "POST", body: JSON.stringify({
            ciphertext: sealed.ciphertext, iv: sealed.iv,
            alg: sealed.alg, layer: sealed.layer }) });
      $("#chatInput").value = "";
      await pollMessages();
    });
  });

  loadSession().then(function () {
    if (demo) {
      $("#demoNote").hidden = false;
      sessionWallet = "0x" + "a1".repeat(32);
      roomId = roomId || "trade_demo_preview_0001";
      var cp = "0x" + "b1".repeat(32);
      room = {
        trade_room_id: roomId, status: "open", network: "starknet-sepolia",
        title: "Preview swap", terms_version: 1,
        terms_hash: "demo0000000000000000",
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        settlement_status: "awaiting_locks",
        sides: {
          a: { signers: 1, locked: 0, confirmed: 0, cancel_requested: 0 },
          b: { signers: 1, locked: 1, confirmed: 0, cancel_requested: 0 }
        },
        signers: [
          { side: "a", signer_address: sessionWallet, locked: false, confirmed_at: null, cancel_requested_at: null },
          { side: "b", signer_address: cp, locked: true, confirmed_at: null, cancel_requested_at: null }
        ],
        portions: [
          { portion_id: "portion_demo_a", side: "a", signer_address: sessionWallet,
            token: "STRK", amount: "25", mode: "private", recipient_address: cp },
          { portion_id: "portion_demo_b", side: "b", signer_address: cp,
            token: "USDC", amount: "40", mode: "public", recipient_address: sessionWallet }
        ]
      };
      render();
      appendMsg("Locked my side. Accept when your portion looks right.", false, Math.floor(Date.now() / 1000) - 120, "PQC · ML-KEM-768");
      setStatus("Preview room: Accept trade (lock) to enable Confirm trade.");
    } else if (roomId) {
      refresh()
        .then(function () { startPolling(); return pollMessages(); })
        .catch(function (e) {
          $("#room").hidden = false;
          setStatus("Could not load this room: " + (e && e.message || e)
            + " Connect a listed signer wallet on Sepolia, or create a room below.", true);
          $("#lobby").hidden = false;
        });
    }
  });
})();
</script>`;

  return `<!doctype html>
<html lang="en">
<head>
${siteHeadHtml({
    page: "Trade room",
    origin,
    path,
    description:
      "Ownerz trade room on Starknet Sepolia: two sides with signers and portions, accept locks the terms hash, confirm after lock, sign in your own wallet, PQC ML-KEM-768 encrypted chat.",
    noindex: true,
  })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}${NAVBAR_CSS}</style>
</head>
<body>
<main>
${navbarHtml(path)}
${body}
${footerHtml()}
</main>
</body>
</html>`;
}

/** Lobby alias: /trade with no room id (create + open forms). */
export function tradeRoomsPage(origin: string): string {
  return tradeRoomPage(origin);
}
