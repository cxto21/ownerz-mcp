// Private channel client: served from KV as /assets/channel.js so
// the Worker bundle stays deployable. Upload to KV key
// ownerz-channel-v1.js before deploying a page that references it.
// Expects CHANNEL_ID and FAVICON_VERSION globals plus the channel
// link-store, recovery, bramble and download clients loaded before.
const $ = (s) => document.querySelector(s);
const paramsToggle = $("#paramsToggle");
if (paramsToggle) paramsToggle.addEventListener("click", () => { const c = $("#chatShell").classList.toggle("params-collapsed"); paramsToggle.setAttribute("aria-expanded", String(!c)); });
if (window.matchMedia && window.matchMedia("(max-width: 1023px)").matches) { $("#chatShell").classList.add("params-collapsed"); if (paramsToggle) paramsToggle.setAttribute("aria-expanded", "false"); }
const enc = new TextEncoder(); const dec = new TextDecoder();
function b64(bytes){let s="";for(const b of new Uint8Array(bytes))s+=String.fromCharCode(b);return btoa(s);}
function unb64(text){const s=atob(text);const out=new Uint8Array(s.length);for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);return out;}
async function sha256Hex(text){const d=await crypto.subtle.digest("SHA-256",enc.encode(text));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,"0")).join("");}
async function sha512Hex(text){const d=await crypto.subtle.digest("SHA-512",enc.encode(text));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,"0")).join("");}
const secret = new URLSearchParams(location.hash.slice(1)).get("k") || "";
let channelLinkScope = "guest";
const channelLinkScopeReady = window.OwnerzChannelLinks.currentScope()
  .then((scope) => { channelLinkScope = scope; return scope; })
  .catch(() => "guest");
if (secret) {
  channelLinkScopeReady.then((scope) => {
    window.OwnerzChannelLinks.save(scope, location.href);
  }).catch(() => {});
}
const recoverBtn = $("#recoverWithWallet");
if (recoverBtn) recoverBtn.addEventListener("click", async () => {
  recoverBtn.disabled = true;
  try {
    $("#missingKeyError").textContent = "Check your wallet to sign the Ownerz recovery message…";
    location.href = await window.OwnerzChannelRecovery.openWithWallet(CHANNEL_ID);
    location.reload();
  } catch (error) {
    $("#missingKeyError").textContent = error.message;
    recoverBtn.disabled = false;
  }
});
const saveRecoveryBtn = $("#saveRecovery");
if (saveRecoveryBtn) saveRecoveryBtn.addEventListener("click", async () => {
  if (!secret) { $("#recoveryNote").textContent = "Open the full link first, then save wallet recovery."; return; }
  saveRecoveryBtn.disabled = true;
  try {
    const out = await window.OwnerzChannelRecovery.saveForChannel(CHANNEL_ID, secret);
    $("#recoveryNote").textContent = out.saved
      ? "Wallet recovery saved. Reopen this chat on any browser from Private chats by signing with your wallet."
      : "Recovery save cancelled. Nothing was charged.";
  } catch (error) {
    $("#recoveryNote").textContent = error.message;
  } finally { saveRecoveryBtn.disabled = false; }
});
const removeSavedLinkBtn = $("#removeSavedLink");
if (removeSavedLinkBtn) removeSavedLinkBtn.addEventListener("click", async () => {
  const scope = await channelLinkScopeReady;
  const removed = window.OwnerzChannelLinks.remove(scope, CHANNEL_ID);
  const note = $("#savedLinkNote");
  if (note) note.textContent = removed
    ? "Cached link removed from this browser. Wallet recovery (if saved) still opens this chat; this open tab keeps its key."
    : "No cached link for this account in this browser.";
});
let accessToken = "", memberId = "", memberToken = "", messageKey = null, lastSeen = 0, cryptoVersion = 2;
// Personal member session (tab memory only): seat token + epoch set
// by channel-member-client after wallet entry; epoch secret rides
// the #k= fragment locally like legacy, never sent to the server.
let memberSession = null;
try { memberSession = JSON.parse(sessionStorage.getItem("ownerz-member-" + CHANNEL_ID) || "null"); } catch {}
const memberMode = Boolean(memberSession && memberSession.member_id && memberSession.member_token);
let replyTo = null, threadFilter = null, channelPqc = null, channelPqcLoading = null;
async function loadChannelPqc(){
  if (channelPqc) return channelPqc;
  if (!channelPqcLoading) channelPqcLoading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/assets/secret-vault.js"; script.async = true;
    script.onload = () => window.OwnerzChannelPqc ? resolve(window.OwnerzChannelPqc) : reject(new Error("PQC module unavailable"));
    script.onerror = () => reject(new Error("PQC module failed to load; message not sent, no downgrade"));
    document.head.appendChild(script);
  });
  channelPqc = await channelPqcLoading;
  return channelPqc;
}
const rendered = new Set();
// v2 (new channels): HKDF-SHA-512 message key, SHA-512 access token and
// fingerprint. v1 is the exact legacy derivation, kept only so links
// created before the migration keep working until they expire.
async function derive(version){
  cryptoVersion = version;
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  if (version === 2) {
    accessToken = await sha512Hex("ownerz-channel-access-v2:" + secret);
    messageKey = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-512", salt: enc.encode(CHANNEL_ID), info: enc.encode("ownerz-channel-aes256gcm-v2") },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    $("#fingerprint").textContent = "v2 " + (await sha512Hex("ownerz-channel-fingerprint-v2:" + secret)).slice(0, 32);
  } else {
    accessToken = await sha256Hex("ownerz-channel-access-v1:" + secret);
    messageKey = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode(CHANNEL_ID), info: enc.encode("ownerz-channel-aes256gcm-v1") },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    $("#fingerprint").textContent = "v1 " + (await sha256Hex("ownerz-channel-fingerprint-v1:" + secret)).slice(0, 16);
  }
}
async function encryptJson(value){
  const pqc = await loadChannelPqc();
  const policy = document.querySelector("#cryptoPolicy")?.value || "pqc";
  const sealed = await pqc.encryptChannelJson(value, secret, CHANNEL_ID, policy);
  document.querySelector("#cryptoBadge").textContent = pqc.channelCryptoBadge(sealed.layer);
  return sealed;
}
async function decryptJson(ciphertext, iv){
  try {
    const pqc = await loadChannelPqc();
    const plain = await pqc.decryptChannelJson(ciphertext, secret, CHANNEL_ID);
    if (plain) return plain;
  } catch (error) {
    // Only legacy payloads may fall through; a v3 envelope that fails
    // PQC decrypt must fail closed, never silently try weaker paths
    // as if it were legacy. Detect v3 marker before falling back.
    try { if (JSON.parse(dec.decode(unb64(ciphertext)))?.v === 3) throw error; } catch (e) { if (e === error) throw e; }
  }
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, messageKey, unb64(ciphertext));
  return JSON.parse(dec.decode(data));
}
async function api(path, body){
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-ownerz-csrf": "1" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const retry = Number(data.retry_after_seconds || (data.extensions && data.extensions.retry_after_seconds) || 0);
    const error = new Error(retry > 0
      ? "Rate limited. Retry in about " + retry + " seconds."
      : (data.detail || data.code || ("HTTP " + res.status)));
    error.code = data.code || ""; error.status = res.status; error.retryAfter = retry; error.data = data;
    throw error;
  }
  return data;
}
// Persistent notice: polling updates #status every 2.5s and must never
// overwrite an action result or error the user still needs to see.
function showNotice(text){ const el = $("#notice"); el.textContent = text; el.style.display = "block"; }
function clearNotice(){ const el = $("#notice"); el.textContent = ""; el.style.display = "none"; }
function memberBody(extra){ return memberMode
  ? { access_mode: "member", epoch: memberSession.epoch, member_id: memberId, member_token: memberToken, ...(extra || {}) }
  : { access_token: accessToken, member_id: memberId, member_token: memberToken, ...(extra || {}) }; }
async function postPlain(plain){
  const sealed = await encryptJson({ alias: $("#alias").value.trim() || "guest", ts: Date.now(), ...plain });
  await api("/api/channels/" + CHANNEL_ID + "/messages",
    memberBody({ ...sealed, ...(plain.parent_message_id ? { parent_message_id: plain.parent_message_id } : {}) }));
}
function setReply(messageId){
  replyTo = messageId;
  $("#text").placeholder = messageId ? "Reply in thread (encrypted)" : "Write an encrypted message";
  renderThreadBar(); if (messageId) $("#text").focus();
}
function setThreadFilter(messageId){ threadFilter = messageId; applyThreadFilter(); renderThreadBar(); }
function applyThreadFilter(){
  document.querySelectorAll("#messages .msg").forEach((el) => {
    el.style.display = !threadFilter || el.dataset.messageId === threadFilter || el.dataset.parentId === threadFilter ? "" : "none";
  });
}
function renderThreadBar(){
  const bar = $("#threadBar"); const parts = [];
  if (threadFilter) parts.push("Viewing one thread.");
  if (replyTo) parts.push("Replying in a thread.");
  bar.textContent = parts.join(" ");
  if (parts.length) {
    const clear = document.createElement("button"); clear.type = "button";
    clear.textContent = "Show all / cancel reply";
    clear.addEventListener("click", () => { setReply(null); setThreadFilter(null); });
    bar.append(" ", clear); bar.style.display = "block";
  } else bar.style.display = "none";
}
async function downloadFile(plain, button){
  button.disabled = true; button.textContent = "Decrypting...";
  try {
    const data = await api("/api/channels/" + CHANNEL_ID + "/files/" + plain.file_id + "/download", memberBody());
    const meta = await decryptJson(data.metadata_ciphertext, data.metadata_iv);
    const fileKey = meta.file_key_b64
      ? await crypto.subtle.importKey("raw", unb64(meta.file_key_b64), { name: "AES-GCM" }, false, ["decrypt"])
      : messageKey;
    const parts = [];
    for (const chunk of data.chunks) {
      parts.push(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(chunk.iv) }, fileKey, unb64(chunk.ciphertext)));
    }
    const blob = new Blob(parts, { type: meta.type || "application/octet-stream" });
    // Async decrypt loses the tap gesture; in-app browsers may drop a
    // programmatic blob download, so leave a visible Save file link
    // beside the button for a real tap (share sheet on mobile).
    const mount = document.createElement("span");
    button.after(mount);
    ownerzSaveBlob(blob, String(meta.name || plain.name || "ownerz-file"), mount);
    button.textContent = "Download decrypted file";
  } catch (error) { $("#status").textContent = error.message; button.textContent = "Retry download"; }
  finally { button.disabled = false; }
}
function renderPlain(plain, mine, meta){
  meta = meta || {};
  const div = document.createElement("div");
  div.className = "msg" + (mine ? " mine" : "") + (meta.parent_message_id ? " reply" : "");
  if (meta.message_id) div.dataset.messageId = meta.message_id;
  if (meta.parent_message_id) div.dataset.parentId = meta.parent_message_id;
  const head = document.createElement("div"); head.className = "alias";
  if (meta.sender_display_name || meta.sender_identity_label) {
    const name = document.createElement("span");
    name.textContent = meta.sender_display_name || meta.sender_username || "member";
    head.appendChild(name);
    const tag = document.createElement("span");
    tag.className = meta.sender_identity_mode === "verified_username" ? "verified-badge" : "anon-tag";
    tag.textContent = meta.sender_identity_label || "";
    head.appendChild(tag);
  } else if (meta.sender_username) {
    // Server-verified identity snapshot: the free-text alias is ignored
    // so it can never spoof a verified name.
    const name = document.createElement("span"); name.textContent = meta.sender_username;
    head.append(name);
    if (meta.sender_pqc_signed) {
      const badge = document.createElement("span"); badge.className = "pqc-badge";
      badge.title = "PQC-signed: controlling this username requires an ML-DSA-44 post-quantum signature in addition to ECDSA P-256. It does not verify real-world identity and does not make payment rails post-quantum.";
      const img = document.createElement("img");
      img.src = "/assets/ownerz-butterfly-favicon-32.png?v=" + FAVICON_VERSION;
      img.alt = ""; img.width = 16; img.height = 16;
      badge.append(img, document.createTextNode("PQC-signed"));
      head.append(badge);
    } else {
      const badge = document.createElement("span"); badge.className = "verified-badge";
      badge.title = "Verified @username: ownership proven by ECDSA P-256 signature. This name has no ML-DSA-44 dual credential, so no PQC-signed badge.";
      badge.textContent = "verified";
      head.append(badge);
    }
  } else {
    const alias = String(plain.alias || "guest");
    const name = document.createElement("span");
    // An unverified alias that looks like a @username is labelled as
    // such, never rendered as a verified identity.
    name.textContent = /^@[a-z][a-z0-9_]{2,23}$/i.test(alias) ? alias + " (unverified)" : alias;
    const tag = document.createElement("span"); tag.className = "anon-tag"; tag.textContent = "anonymous";
    head.append(name, tag);
  }
  div.append(head);
  if (plain.type === "file" && plain.file_id) {
    const body = document.createElement("div");
    body.textContent = "Encrypted file: " + (plain.name || "file") + " (" + Math.max(1, Math.round((plain.size || 0) / 1024)) + " KB)";
    const button = document.createElement("button"); button.type = "button";
    button.textContent = "Download decrypted file";
    button.addEventListener("click", () => downloadFile(plain, button));
    div.append(body, button);
  } else if (plain.type === "payment" && plain.payment_link_id) {
    const card = document.createElement("div"); card.className = "paycard";
    const title = document.createElement("div");
    title.textContent = "Payment request: " + (plain.amount_display || "") + " · " + (plain.allowed_modes || "both");
    const status = document.createElement("div"); status.className = "small";
    status.dataset.paymentStatus = plain.payment_link_id; status.textContent = "Status: active";
    const pay = document.createElement("a");
    pay.href = "/pay/" + plain.payment_link_id; pay.target = "_blank"; pay.rel = "noopener";
    pay.dataset.paymentPay = plain.payment_link_id; pay.textContent = "Pay";
    card.append(title, status, pay); div.append(card);
  } else {
    const body = document.createElement("div"); body.textContent = plain.text || "";
    div.append(body);
  }
  if (meta.message_id) {
    const actions = document.createElement("div"); actions.className = "actions";
    const reply = document.createElement("button"); reply.type = "button"; reply.textContent = "Reply";
    reply.addEventListener("click", () => setReply(meta.parent_message_id || meta.message_id));
    actions.append(reply);
    if (!meta.parent_message_id) {
      const thread = document.createElement("button"); thread.type = "button";
      thread.dataset.threadCount = meta.message_id;
      thread.textContent = "Thread" + (meta.reply_count ? " (" + meta.reply_count + ")" : "");
      thread.addEventListener("click", () => setThreadFilter(threadFilter === meta.message_id ? null : meta.message_id));
      actions.append(thread);
    }
    if (meta.expires_at) {
      const ttl = document.createElement("span"); ttl.className = "small";
      ttl.textContent = "auto-deletes " + new Date(meta.expires_at * 1000).toLocaleTimeString();
      actions.append(ttl);
    }
    div.append(actions);
  }
  $("#messages").append(div); applyThreadFilter();
  $("#messages").scrollTop = $("#messages").scrollHeight;
}
function render(alias, text, mine){ renderPlain({ alias, text }, mine); }
let pollCount = 0; let paymentsEnabled = false;
function applyFeatureConfig(data){
  const files = data.allow_files === true, payments = data.allow_payments === true; paymentsEnabled = payments;
  $("#file").disabled = !files; $("#sendFile").disabled = !files;
  $("#fileNote").textContent = files
    ? "Encrypted files enabled by the creator at creation (immutable)."
    : "Encrypted files are disabled for this channel. The creator chose this at creation and it cannot be changed.";
  $("#payAmount").disabled = !payments; $("#payCurrency").disabled = !payments;
  $("#payMode").disabled = !payments; $("#requestPay").disabled = !payments;
  $("#payNote").textContent = payments
    ? "In-chat payments enabled by the creator at creation (immutable)."
    : "In-chat payments are disabled for this channel. The creator chose this at creation and it cannot be changed.";
}
async function refreshPaymentStatuses(){
  if (!document.querySelector("[data-payment-status]")) return;
  const data = await api("/api/channels/" + CHANNEL_ID + "/payments", memberBody());
  for (const payment of data.payments || []) {
    document.querySelectorAll("[data-payment-status]").forEach((el) => {
      if (el.dataset.paymentStatus === payment.payment_link_id) {
        el.textContent = "Status: " + payment.status + (payment.status === "paid"
          ? (payment.paid_by ? " · paid by " + payment.paid_by : "") + " · payout owed to creator address" : "");
      }
    });
    document.querySelectorAll("[data-payment-pay]").forEach((el) => {
      if (el.dataset.paymentPay === payment.payment_link_id && payment.status !== "active") {
        el.textContent = payment.status === "paid" ? "Paid" : "Expired";
        el.removeAttribute("href");
      }
    });
  }
}
async function poll(){
  const data = await api("/api/channels/" + CHANNEL_ID + "/messages",
    memberBody({ after: lastSeen }));
  if (data.name_ciphertext && $("#title").dataset.named !== "1") {
    try { const named = await decryptJson(data.name_ciphertext, data.name_iv);
      if (named.name) $("#title").textContent = named.name; $("#title").dataset.named = "1"; } catch {}
  }
  for (const message of data.messages) {
    lastSeen = Math.max(lastSeen, message.created_at);
    if (rendered.has(message.message_id)) continue;
    rendered.add(message.message_id);
    try { const plain = await decryptJson(message.ciphertext, message.iv);
      renderPlain(plain, message.member_id === memberId, message);
    } catch { render("unknown", "[cannot decrypt with this link key]", false); }
    if (message.parent_message_id) {
      const btn = document.querySelector('[data-thread-count="' + message.parent_message_id + '"]');
      if (btn) { const n = document.querySelectorAll('[data-parent-id="' + message.parent_message_id + '"]').length;
        btn.textContent = "Thread (" + n + ")"; }
    }
  }
  applyFeatureConfig(data); applyGateConfig(data);
  $("#ephemeralNote").textContent = data.message_ttl_seconds > 0
    ? "Ephemeral channel: messages auto-delete after " + (data.message_ttl_seconds >= 3600 ? "1 hour" : "5 minutes") + " (creator chose this at creation, immutable)."
    : "";
  pollCount += 1;
  if (pollCount % 4 === 1) refreshPaymentStatuses().catch(() => {});
  const mins = Math.max(0, Math.round(data.time_remaining_seconds / 60));
  $("#status").textContent = data.members_online + " online · expires in " + mins + " min · ciphertext only on the server";
}
async function send(){
  const text = $("#text").value.trim(); if (!text) return;
  $("#send").disabled = true;
  try {
    const parent = replyTo;
    const sealed = await encryptJson({ alias: $("#alias").value.trim() || "guest", text, ts: Date.now(),
      ...(parent ? { parent_message_id: parent } : {}) });
    await api("/api/channels/" + CHANNEL_ID + "/messages",
      memberBody({ ...sealed,
        ...(parent ? { parent_message_id: parent } : {}) }));
    $("#text").value = ""; setReply(null); clearNotice(); await poll();
  } catch (error) {
    if (error.code === "token_gate_clearance_required") {
      applyGateConfig(error.data || {});
      showNotice("Message not sent: token-gate clearance required. Clear it in the token-gate section above.");
    } else showNotice("Message not sent: " + error.message);
  }
  finally { $("#send").disabled = false; }
}
async function sendFile(){
  const file = $("#file").files && $("#file").files[0];
  if (!file) { $("#status").textContent = "Choose a file first (up to 5 MB)."; return; }
  if (file.size < 1 || file.size > 5 * 1024 * 1024) { $("#status").textContent = "File must be between 1 byte and 5 MB."; return; }
  $("#sendFile").disabled = true;
  try {
    const quote = await api("/api/channels/" + CHANNEL_ID + "/files/quote", memberBody({ plaintext_size: file.size }));
    $("#status").textContent = "Encrypting " + file.name + " in this tab. Quote: " + quote.credits + " credits for " + quote.chunk_count + " chunks until channel expiry.";
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fileKeyRaw = crypto.getRandomValues(new Uint8Array(32));
    const fileKey = await crypto.subtle.importKey("raw", fileKeyRaw, { name: "AES-GCM" }, false, ["encrypt"]);
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 256 * 1024) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, fileKey, bytes.slice(offset, offset + 256 * 1024));
      chunks.push({ ciphertext: b64(sealed), iv: b64(iv) });
    }
    const meta = await encryptJson({ name: file.name, type: file.type, size: file.size, last_modified: file.lastModified, file_key_b64: b64(fileKeyRaw) });
    fileKeyRaw.fill(0);
    const uploaded = await api("/api/channels/" + CHANNEL_ID + "/files", memberBody({
      plaintext_size: file.size, metadata_ciphertext: meta.ciphertext, metadata_iv: meta.iv,
      chunks, idempotency_key: "file-" + Date.now() + "-" + Math.random().toString(36).slice(2),
    }));
    await postPlain({ type: "file", file_id: uploaded.file_id, name: file.name, size: file.size });
    $("#file").value = ""; await poll();
    showNotice("Encrypted file sent. Charged " + uploaded.credits_charged + " credits; server holds ciphertext only.");
  } catch (error) {
    showNotice(/401|403|session|auth/i.test(error.message)
      ? "Sign in to Ownerz in this browser first (home page), then retry the upload. Nothing was charged."
      : "File not sent: " + error.message);
  } finally { $("#sendFile").disabled = false; }
}
let pendingPaymentCard = null;
async function requestPayment(){
  const amount = Number($("#payAmount").value);
  if (!pendingPaymentCard && (!Number.isFinite(amount) || amount < 0.01 || amount > 100)) {
    showNotice("Payment amount must be between USD 0.01 and USD 100."); return;
  }
  $("#requestPay").disabled = true;
  try {
    if (!pendingPaymentCard) {
      const link = await api("/api/channels/" + CHANNEL_ID + "/payment-links", memberBody({
        amount_usd: amount, currency: $("#payCurrency").value,
        mode: $("#payMode").value, expires_in_seconds: 604800,
      }));
      pendingPaymentCard = { type: "payment", payment_link_id: link.payment_link_id, url: link.url,
        amount_display: link.amount_display, allowed_modes: link.allowed_modes };
    }
    // If posting the card fails (e.g. rate limit), keep the created link
    // and retry only the card post; never create a second link.
    await postPlain(pendingPaymentCard);
    pendingPaymentCard = null;
    await poll(); await refreshPaymentStatuses();
    showNotice("Payment request shared in this channel. Payout goes to your wallet address via escrow; no credits are issued.");
  } catch (error) {
    const kept = pendingPaymentCard ? " The payment link was created (" + pendingPaymentCard.url + "); press Request payment again to share its card here." : "";
    showNotice((/401|403|session|auth|wallet/i.test(error.message) && !pendingPaymentCard
      ? "Sign in with your verified wallet in this browser first (home page), then retry."
      : "Payment request not shared: " + error.message) + kept);
  } finally { $("#requestPay").disabled = !paymentsEnabled; }
}
let myIdentity = null;
function parseKeyBackup(text){
  // Backup format from registration: ECDSA private JWK JSON, plus an
  // optional ML-DSA-44 PKCS8 base64 block for dual credentials.
  let ecdsaJwk = null;
  const jsonMatch = text.match(/\{[^{}]*"kty"\s*:\s*"EC"[^{}]*\}/);
  if (jsonMatch) { try { ecdsaJwk = JSON.parse(jsonMatch[0]); } catch {} }
  let pqcPkcs8 = null;
  const labelled = text.match(/ML-DSA-44 private key[^:]*:\s*([A-Za-z0-9+/=]{200,})/);
  if (labelled) pqcPkcs8 = labelled[1];
  else {
    const longTokens = text.match(/[A-Za-z0-9+/=]{1000,}/g) || [];
    if (longTokens.length) pqcPkcs8 = longTokens.sort((a, b) => b.length - a.length)[0];
  }
  return { ecdsaJwk, pqcPkcs8 };
}
async function useIdentity(){
  const username = $("#identityUsername").value.trim().replace(/^@/, "").toLowerCase();
  const backup = $("#identityKey").value;
  if (!username) { showNotice("Type your @username first, or stay anonymous."); return; }
  if (!backup.trim()) { showNotice("Paste your username private key backup to sign once. It never leaves this tab."); return; }
  $("#useIdentity").disabled = true;
  try {
    const { ecdsaJwk, pqcPkcs8 } = parseKeyBackup(backup);
    if (!ecdsaJwk || !ecdsaJwk.d) throw new Error("Could not find the ECDSA private JWK in that backup.");
    const challenge = await api("/api/channels/" + CHANNEL_ID + "/identity/challenge",
      memberBody({ username }));
    const ecdsaKey = await crypto.subtle.importKey("jwk", ecdsaJwk,
      { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
      ecdsaKey, enc.encode(challenge.sign_this));
    const body = { username, challenge_id: challenge.challenge_id, signature_base64: b64(signature) };
    if (challenge.pqc_required) {
      if (!pqcPkcs8) throw new Error("@" + username + " is a dual PQC credential: paste the full backup including the ML-DSA-44 private key.");
      let pqcKey;
      try {
        pqcKey = await crypto.subtle.importKey("pkcs8", unb64(pqcPkcs8), { name: "ML-DSA-44" }, false, ["sign"]);
      } catch { throw new Error("This browser cannot sign ML-DSA-44, so a dual PQC username cannot be proven here. Stay anonymous or use a browser with native ML-DSA-44."); }
      body.pqc_signature_base64 = b64(await crypto.subtle.sign({ name: "ML-DSA-44" }, pqcKey, enc.encode(challenge.sign_this)));
    }
    const data = await api("/api/channels/" + CHANNEL_ID + "/identity/verify", memberBody(body));
    myIdentity = data.identity;
    $("#alias").value = data.identity.username;
    $("#alias").disabled = true;
    $("#clearIdentity").hidden = false;
    $("#identityStatus").textContent = "You are " + data.identity.username + " in this channel"
      + (data.identity.pqc_signed ? " with the butterfly PQC-signed badge (ML-DSA-44 verified)." : " (verified, ECDSA-only name, no PQC badge).")
      + " Members see this name on your messages; no wallet is shown.";
    clearNotice(); await poll();
  } catch (error) { showNotice("Identity not set: " + error.message + " You are still anonymous."); }
  finally {
    // Private key material never lingers in the DOM after signing.
    $("#identityKey").value = "";
    $("#useIdentity").disabled = false;
  }
}
async function clearIdentity(){
  try {
    await api("/api/channels/" + CHANNEL_ID + "/identity/clear", memberBody());
    myIdentity = null;
    $("#alias").disabled = false; $("#alias").value = "";
    $("#clearIdentity").hidden = true;
    $("#identityStatus").textContent = "You are anonymous in this channel again. Messages already posted keep the verified name they were sent with.";
    await poll();
  } catch (error) { showNotice("Could not clear identity: " + error.message); }
}

// Token-gate clearing on the channel's network (Starknet Sepolia or
// Starknet mainnet, both open; gateInfo carries network, chain, RPC,
// token addresses, and the labeled pool fee from the server, and the
// challenge re-reads the pool fee live). Anonymous stays the default:
// connecting a wallet here only mobilises the threshold through the
// anonymizer and returns it to a shielded note in the same transaction
// (bearer proof, pool fee shielded, borrowed/sequential reuse
// possible, threshold and timing public). The wallet address is sent
// only to fill the open-note recipient in the challenge actions; it is
// not stored, never shown to members, and no viewing key is requested.
let gateInfo = null, gateClearedUntil = 0, gateAccount = null, gateChallenge = null;
function gateSay(text){ $("#gateStatus").textContent = text; }
function gateCanonFelt(v){ return "0x" + BigInt(v).toString(16); }
function gateNetLabel(){ return (gateInfo && gateInfo.network) || "Starknet Sepolia testnet"; }
function gateFeeText(){
  const fee = (gateChallenge && gateChallenge.pool_fee_strk)
    || (gateInfo && gateInfo.pool_fee_strk) || null;
  return fee ? fee + " STRK pool fee" : "the STRK20 pool fee for " + gateNetLabel();
}
function gateLive(status){ return typeof status === "string" && status.indexOf("live_") === 0; }
function applyGateConfig(data){
  if (data && data.token_gate) gateInfo = data.token_gate;
  if (data && data.token_gate_clearance && data.token_gate_clearance.cleared_until) {
    gateClearedUntil = Number(data.token_gate_clearance.cleared_until);
  }
  const required = !!(gateInfo && gateInfo.mode && gateInfo.mode !== "off");
  $("#gateSection").hidden = !required;
  if (!required) return;
  const cleared = gateClearedUntil > Date.now() / 1000;
  $("#gateNote").textContent = "Token gate on " + gateNetLabel() + " ("
    + (gateInfo.mode === "public_read_write" ? "link holders read, cleared members write" : "clearance required to read and write")
    + "): mobilise exactly " + gateInfo.threshold + " shielded " + gateInfo.token + " through the " + gateInfo.token + " gate anonymizer on " + gateNetLabel() + "; it returns to a shielded note in the same transaction, plus " + gateFeeText() + " from shielded STRK (read live from the pool before signing; about 2 STRK on Sepolia, about 4.5 STRK on mainnet at last verification). Bearer proof: borrowed capital satisfies it and the same capital can clear seats sequentially. Threshold and timing are public; your total shielded balance, notes and wallet are not shown to members, Ownerz never asks for a viewing key, and you stay anonymous by default. Recheck every "
    + Math.round(gateInfo.recheck_seconds / 3600) + "h, never per message."
    + (gateLive(gateInfo.status) ? "" : " Clearance is gated until the " + gateNetLabel() + " gate anonymizer and token addresses for this token are configured.")
    + (cleared ? " You are cleared until " + new Date(gateClearedUntil * 1000).toLocaleString() + "." : "");
  $("#clearGate").textContent = cleared ? "Clear token gate again (recheck)" : "Clear token gate";
}
function gateErrText(e){
  const code = (e && (e.code || (e.error && e.error.code) || (e.data && e.data.code))) || "";
  const msg = (e && (e.message || (e.error && e.error.message))) || String(e || "");
  return (code ? code + " " : "") + msg;
}
function humanGateError(e){
  const text = gateErrText(e);
  const need = gateInfo ? gateInfo.threshold + " " + gateInfo.token + " plus " + gateFeeText() : "the threshold plus the pool fee";
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(text)) return "Not enough shielded balance: clearance needs " + need + ", shielded. Shield the gate token and STRK on " + gateNetLabel() + " in Ready (Privacy / shield), wait about 10 blocks for the note to mature, then clear again. Public balance does not count. No funds moved.";
  if (/NOT_REGISTERED|not registered/i.test(text)) return "This wallet is not registered in the STRK20 pool yet. Enable private tokens inside Ready, shield " + need + ", wait about 10 blocks, then clear again. No funds moved.";
  if (/INVALID_REQUEST_PAYLOAD/i.test(text)) return "The wallet rejected the STRK20 request before submitting anything (INVALID_REQUEST_PAYLOAD). No funds moved. Check " + gateNetLabel() + " with Ready/Xverse or Bramble updated and " + need + " shielded, then clear again.";
  if (/USER_REFUSED|user refused|rejected/i.test(text)) return "You rejected the request in the wallet. Nothing was submitted and no funds moved.";
  return text;
}
async function connectGateWallet(){
  if (gateAccount && gateAccount.address) return gateAccount;
  gateSay("Detecting wallet...");
  const mod = await import("/assets/wallet.js?v=0.32.1");
  const store = mod.createStore(); let wallets = store.getWallets();
  for (let i = 0; i < 20 && !wallets.length; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (store._refreshInjectedWallets) store._refreshInjectedWallets();
    wallets = store.getWallets();
  }
  wallets = ownerzMergeBramble(mod, wallets);
  const wallet = wallets[0];
  if (!wallet) throw new Error("No Starknet wallet detected. Unlock Ready, Bramble (desktop), or Xverse, allow this site, then retry.");
  const rpcUrl = (gateInfo && gateInfo.rpc_url) || "https://starknet-sepolia-rpc.publicnode.com";
  const provider = new mod.RpcProvider({ nodeUrl: rpcUrl });
  gateSay("Approve the connection in " + (wallet.name || "your wallet") + " on " + gateNetLabel() + ". This only connects the site; your wallet is not shown to members.");
  gateAccount = await mod.WalletAccountV6.connect(provider, wallet);
  if (!gateAccount || !gateAccount.address) throw new Error("Wallet connected without an address.");
  try {
    const feature = wallet.features && wallet.features["starknet:walletApi"];
    const request = feature && feature.request && feature.request.bind(feature);
    if (request) {
      const wantedFelt = (gateInfo && gateInfo.chain_id_felt) || "0x534e5f5345504f4c4941";
      const wantedName = (gateInfo && gateInfo.chain_id) || "SN_SEPOLIA";
      const onChain = (v) => String(v).toLowerCase() === wantedFelt || String(v) === wantedName;
      let chainId = await request({ type: "wallet_requestChainId" });
      if (!onChain(chainId)) {
        gateSay("Approve switching to " + gateNetLabel() + "...");
        await request({ type: "wallet_switchStarknetChain", params: { chainId: wantedFelt } });
        chainId = await request({ type: "wallet_requestChainId" });
        if (!onChain(chainId)) {
          throw new Error("Wallet is not on " + gateNetLabel() + ". Switch network in your wallet, then retry. No funds moved.");
        }
      }
    }
  } catch (e) { if (/Wallet is not on/.test(String((e && e.message) || e))) throw e; }
  gateSay("Wallet connected on " + gateNetLabel() + " (not shown to members).");
  return gateAccount;
}
async function preflightGate(acct, challenge){
  const gateTokenAddress = challenge.token_address || gateInfo.token_address;
  const strkTokenAddress = challenge.strk_token_address || gateInfo.strk_token_address;
  const needText = gateInfo.threshold + " " + gateInfo.token + " plus " + gateFeeText();
  if (!gateTokenAddress || !strkTokenAddress) throw new Error("Gate token addresses are not configured for " + gateNetLabel() + " yet. No funds moved.");
  gateSay("Clearance needs " + needText + ", shielded. Ownerz does not read your shielded balance; your wallet checks internally when you sign.");
}
async function clearGate(){
  $("#clearGate").disabled = true;
  try {
    if (!gateInfo || gateInfo.mode === "off") throw new Error("This channel has no token gate.");
    if (!gateLive(gateInfo.status)) {
      throw new Error("Clearance is gated until the Ownerz " + gateNetLabel() + " gate anonymizer and token addresses for this token are configured; the channel rule is enforced but no clearance can be issued yet. Ownerz never asks for a viewing key.");
    }
    const acct = await connectGateWallet();
    gateSay("Requesting a clearance challenge (pool fee read live for " + gateNetLabel() + ")...");
    const challenge = await api("/api/channels/" + CHANNEL_ID + "/gate/challenge",
      memberBody({ wallet_address: acct.address }));
    gateChallenge = challenge;
    if (!gateLive(challenge.status) || challenge.wallet_api_actions_template) {
      throw new Error("Clearance is not live yet (status: " + (challenge.status || "unknown") + "). No funds moved.");
    }
    await preflightGate(acct, challenge);
    if (typeof acct.strk20InvokeTransaction !== "function") {
      throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble and reconnect. No funds were sent.");
    }
    gateSay("Approve the token-gate clearance in your wallet on " + gateNetLabel() + ": exactly " + gateInfo.threshold + " shielded " + gateInfo.token + " mobilises through the anonymizer and returns to a shielded note in the same transaction, plus " + gateFeeText() + ". Proving can take a while.");
    let submitted;
    try {
      submitted = await acct.strk20InvokeTransaction(challenge.wallet_api_actions);
    } catch (e) {
      if (!/NOT_REGISTERED|not registered/i.test(gateErrText(e))) throw e;
      // Register must be its own request, then retry the clearance once.
      gateSay("Registering in the STRK20 pool first. Approve in your wallet.");
      await acct.strk20InvokeTransaction([{ type: "register" }]);
      gateSay("Registered. Approve the token-gate clearance now.");
      submitted = await acct.strk20InvokeTransaction(challenge.wallet_api_actions);
    }
    const txHash = (submitted && (submitted.transaction_hash || submitted.transactionHash)) || "";
    if (!txHash) throw new Error("Wallet returned no transaction hash. Check wallet activity; do not clear again until status is clear.");
    let cleared = null;
    for (let i = 0; i < 24 && !cleared; i++) {
      gateSay("Clearance submitted (" + txHash.slice(0, 14) + "...). Verifying on-chain. Do not clear again.");
      try {
        cleared = await api("/api/channels/" + CHANNEL_ID + "/gate/verify",
          memberBody({ challenge_id: challenge.challenge_id, tx_hash: txHash }));
      } catch (e) {
        if ((e.code === "gate_tx_not_succeeded" || e.code === "gate_clearance_not_found") && i < 23) {
          await new Promise((r) => setTimeout(r, 5000));
        } else throw e;
      }
    }
    if (!cleared) throw new Error("Verification still pending for tx " + txHash + ". Do not clear again; reload the channel in a minute.");
    gateClearedUntil = Number(cleared.cleared_until || 0);
    applyGateConfig(cleared);
    gateSay("Token gate cleared until " + new Date(gateClearedUntil * 1000).toLocaleString() + ". Recheck is periodic, never per message; your wallet was not shown to members.");
    clearNotice();
    await poll().catch(() => {});
  } catch (e) {
    gateSay("Token gate not cleared: " + humanGateError(e));
  } finally { $("#clearGate").disabled = false; }
}
$("#useIdentity").addEventListener("click", useIdentity);
$("#clearGate").addEventListener("click", clearGate);
$("#clearIdentity").addEventListener("click", clearIdentity);
$("#sendFile").addEventListener("click", sendFile);
$("#requestPay").addEventListener("click", requestPayment);
$("#send").addEventListener("click", send);
$("#text").addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
$("#openFullChannelLink").addEventListener("click", async () => {
  const parsed = window.OwnerzChannelLinks.parseFullLink($("#fullChannelLink").value.trim());
  if (!parsed || parsed.channelId !== CHANNEL_ID) {
    $("#missingKeyError").textContent = "That is not the full link for this channel. Ask the creator or your agent for this channel's link ending in #k=… Nothing was signed.";
    return;
  }
  const scope = await channelLinkScopeReady;
  window.OwnerzChannelLinks.save(scope, parsed.url);
  location.href = parsed.url;
  location.reload();
});
(async () => {
  if (!secret) {
    const scope = await channelLinkScopeReady;
    const savedLink = window.OwnerzChannelLinks.get(scope, CHANNEL_ID);
    if (savedLink) { location.replace(savedLink); return; }
    document.body.classList.add("missing-key-mode");
    $("#missingKey").hidden = false;
    $("#status").textContent = "Recover with your wallet, or paste the full channel link with its #k= key.";
    $("#fullChannelLink").focus();
    return;
  }
  try {
    // The version is not in the link (the fragment format is unchanged),
    // so try the current v2 derivation first and fall back to legacy v1
    // only when the server denies access. A denied attempt consumes no
    // seat; other errors (full, expired, not found) are final. The join
    // response also reports crypto_version, checked below.
    let joined;
    await derive(2);
    if (memberMode) {
      memberId = memberSession.member_id; memberToken = memberSession.member_token;
      $("#status").textContent = "Personal wallet access · epoch " + memberSession.epoch;
    } else {
    try {
      joined = await api("/api/channels/" + CHANNEL_ID + "/join", { access_token: accessToken });
    } catch (error) {
      if (error.code !== "channel_access_denied") throw error;
      await derive(1);
      joined = await api("/api/channels/" + CHANNEL_ID + "/join", { access_token: accessToken });
    }
    if (joined.crypto_version && joined.crypto_version !== cryptoVersion) {
      await derive(joined.crypto_version);
    }
    memberId = joined.member_id; memberToken = joined.member_token;
    applyGateConfig(joined);
    }
    try { await poll(); } catch (error) {
      if (error.code === "token_gate_clearance_required") {
        applyGateConfig(error.data || {});
        $("#status").textContent = "Token-gate clearance required. Clear it in the token-gate section above.";
      } else throw error;
    }
    setInterval(() => poll().catch((e) => {
      if (e.code === "token_gate_clearance_required") {
        applyGateConfig(e.data || {});
        $("#status").textContent = "Token-gate clearance required. Clear it in the token-gate section above.";
      } else $("#status").textContent = e.message;
    }), 2500);
  } catch (error) { $("#status").textContent = error.message; }
})();
