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
<script>window.__TRADE_ALG__=${JSON.stringify(TRADE_ROOM_CHAT_ALG)};window.__TRADE_ROOM_ID__=${JSON.stringify(id)};</script>
<script src="/assets/trade.js?v=0.32.98"></script>`;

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
