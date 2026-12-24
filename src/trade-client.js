// Trade room client: served from KV as /assets/trade.js so the
// Worker bundle stays deployable. Upload to KV key
// ownerz-trade-v1.js before deploying a page that references it.
// Expects window.__TRADE_ALG__ and window.__TRADE_ROOM_ID__.
(function () {
  "use strict";
  var ALG = window.__TRADE_ALG__;
  var MAX_TILES = 10, MAX_MSGS = 100;
  var $ = function (s) { return document.querySelector(s); };
  var demo = new URLSearchParams(location.search).get("demo") === "1";
  var roomId = window.__TRADE_ROOM_ID__ || (location.pathname.match(/^\\/trade\\/(trade_[A-Za-z0-9_-]{16,64})/) || [])[1] || "";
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
