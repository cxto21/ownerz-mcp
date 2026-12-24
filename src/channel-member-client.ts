// Per-member access client: one room link/QR claim, wallet entry,
// owner approval queue, revoke + epoch rotation. Epoch secrets live
// only in tab memory/sessionStorage; Ownerz receives ciphertext
// wraps + ACL metadata only.
export const CHANNEL_MEMBER_CLIENT_JS = String.raw`
(function () {
  const $ = (s) => document.querySelector(s);
  const panel = $("#memberAccessPanel");
  if (!panel) return;
  const note = $("#memberAccessNote");
  const inviteCred = new URLSearchParams(location.hash.slice(1)).get("invite") || "";
  const epochSecretFromHash = new URLSearchParams(location.hash.slice(1)).get("k") || "";
  async function api(path, body, method) {
    const res = await fetch(path, {
      method: method || (body ? "POST" : "GET"),
      headers: { "content-type": "application/json", "x-ownerz-csrf": "1" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || data.code || ("HTTP " + res.status));
    return data;
  }
  const base = "/api/private-channels/" + encodeURIComponent(CHANNEL_ID);
  function say(text) { if (note) note.textContent = text; }
  function randomSecret() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  }
  // Guest claim: tap 1 connect wallet (navbar), tap 2 claim.
  const claimBtn = $("#claimAccess");
  if (inviteCred && claimBtn) {
    $("#claimBox").hidden = false;
    claimBtn.addEventListener("click", async () => {
      claimBtn.disabled = true;
      try {
        say("Binding your wallet + ML-KEM-768 member key…");
        await window.OwnerzChannelRecovery.ensureKey();
        const mode = $("#identityMode").value;
        const out = await api(base + "/member-invites/accept", {
          credential: inviteCred, identity_mode: mode,
          display_name: $("#claimAlias").value.trim() || undefined,
          username: $("#claimUsername").value.trim() || undefined,
        });
        say(out.next_step + " Identity: " + out.member.identity_label
          + (out.similar_name_warnings && out.similar_name_warnings.length
            ? " Warning: similar name already in room." : ""));
        history.replaceState(null, "", location.pathname);
      } catch (e) { say(e.message); }
      finally { claimBtn.disabled = false; }
    });
  }
  // Member entry: wallet session + ACL, unwrap epoch locally.
  const enterBtn = $("#enterAsMember");
  if (enterBtn) enterBtn.addEventListener("click", async () => {
    enterBtn.disabled = true;
    try {
      const out = await api(base + "/member-enter", {});
      const wrap = out.epoch_wraps.find((w) => w.epoch === out.current_epoch);
      if (!wrap) throw new Error("No current-epoch wrap yet; owner/admin must wrap it.");
      say("Sign with your wallet to unwrap your personal epoch key…");
      const plain = await window.OwnerzChannelRecovery.openEpochWrap(wrap.envelope, CHANNEL_ID);
      sessionStorage.setItem("ownerz-member-" + CHANNEL_ID, JSON.stringify({
        member_id: out.member_id, member_token: out.member_token, epoch: out.current_epoch,
      }));
      location.href = location.pathname + "#k=" + plain.secret;
      location.reload();
    } catch (e) { say(e.message); enterBtn.disabled = false; }
  });
  // Owner: enable personal access (fresh epoch, own wrap).
  const enableBtn = $("#enableMemberAccess");
  if (enableBtn) enableBtn.addEventListener("click", async () => {
    enableBtn.disabled = true;
    try {
      const epochSecret = epochSecretFromHash || randomSecret();
      const envelope = await window.OwnerzChannelRecovery.sealOwnEpoch(epochSecret, CHANNEL_ID, 1);
      const out = await api(base + "/member-access/enable", {
        access_mode: $("#accessMode").value, owner_epoch_envelope: envelope,
      });
      say("Personal access on · epoch " + out.current_epoch + " · " + out.bearer_link);
      sessionStorage.setItem("ownerz-epoch-" + CHANNEL_ID, epochSecret);
    } catch (e) { say(e.message); }
    finally { enableBtn.disabled = false; }
  });
  // Owner: ONE room invite link/QR (default), share sheet/copy.
  const inviteBtn = $("#createRoomInvite");
  if (inviteBtn) inviteBtn.addEventListener("click", async () => {
    inviteBtn.disabled = true;
    try {
      const out = await api(base + "/member-invites", {
        kind: "room", role: $("#inviteRole").value,
        max_claims: Number($("#inviteMaxClaims").value || 20),
        expires_in_seconds: Number($("#inviteTtl").value || 604800),
        approval_mode: $("#inviteApproval").value,
        auto_approve_cap: Number($("#inviteMaxClaims").value || 20),
      });
      $("#inviteUrl").value = out.invite_url;
      $("#inviteQr").innerHTML = out.share.qr_svg || "";
      $("#inviteBox").hidden = false;
      say("One room link ready. Guests claim personal access; anonymous aliases always need your approval.");
    } catch (e) { say(e.message); }
    finally { inviteBtn.disabled = false; }
  });
  const shareBtn = $("#shareInvite");
  if (shareBtn) shareBtn.addEventListener("click", async () => {
    const url = $("#inviteUrl").value;
    if (navigator.share) { try { await navigator.share({ title: "Ownerz private room", url }); return; } catch {} }
    await navigator.clipboard.writeText(url).catch(() => {});
    say("Invite link copied.");
  });
  // Owner queue: approve (wrap epoch in same tap) / reject / revoke.
  async function currentEpochSecret() {
    const saved = sessionStorage.getItem("ownerz-epoch-" + CHANNEL_ID);
    if (saved) return saved;
    if (epochSecretFromHash) return epochSecretFromHash;
    const out = await api(base + "/member-enter", {});
    const wrap = out.epoch_wraps.find((w) => w.epoch === out.current_epoch);
    const plain = await window.OwnerzChannelRecovery.openEpochWrap(wrap.envelope, CHANNEL_ID);
    sessionStorage.setItem("ownerz-epoch-" + CHANNEL_ID, plain.secret);
    return plain.secret;
  }
  async function refreshQueue() {
    const box = $("#approvalQueue");
    if (!box) return;
    try {
      const data = await api(base + "/approval-queue");
      box.innerHTML = "";
      if (!data.queue.length) { box.textContent = "No pending claims."; return; }
      for (const m of data.queue) {
        const row = document.createElement("div"); row.className = "row";
        const label = document.createElement("span"); label.className = "small";
        label.textContent = (m.display_name || m.member_short_id) + " · " + m.identity_label
          + " · " + m.role + " · " + m.status
          + (m.similar_name_warnings.length ? " · ⚠ similar name" : "");
        const approve = document.createElement("button"); approve.type = "button"; approve.textContent = "Approve";
        approve.addEventListener("click", async () => {
          approve.disabled = true;
          try {
            const secret = await currentEpochSecret();
            const members = await api(base + "/members");
            const envelope = await window.OwnerzChannelRecovery.sealEpochFor(
              m.public_key, secret, CHANNEL_ID, members.current_epoch);
            const assigned = prompt("Display name (optional, locked; names may repeat)", m.display_name || "");
            const out = await api(base + "/members/" + m.member_id + "/decide", {
              decision: "approve", wrapped_epoch_envelope: envelope,
              ...(assigned ? { display_name: assigned, lock_display_name: true } : {}),
            });
            say(out.next_step); refreshQueue(); refreshMembers();
          } catch (e) { say(e.message); approve.disabled = false; }
        });
        const reject = document.createElement("button"); reject.type = "button"; reject.textContent = "Reject";
        reject.addEventListener("click", async () => {
          await api(base + "/members/" + m.member_id + "/decide", { decision: "reject" }).catch((e) => say(e.message));
          refreshQueue();
        });
        row.append(label, approve, reject); box.appendChild(row);
      }
    } catch { box.textContent = "Approval queue is owner/admin only."; }
  }
  async function refreshMembers() {
    const box = $("#memberList");
    if (!box) return;
    try {
      const data = await api(base + "/members");
      box.innerHTML = "";
      for (const m of data.members) {
        const row = document.createElement("div"); row.className = "row";
        const label = document.createElement("span"); label.className = "small";
        label.textContent = (m.display_name || m.member_short_id) + " · " + m.identity_label
          + " · " + m.role + " · " + m.status;
        row.appendChild(label);
        if (m.role !== "owner" && m.status === "active") {
          const revoke = document.createElement("button"); revoke.type = "button"; revoke.textContent = "Revoke";
          revoke.addEventListener("click", async () => {
            if (!confirm("Revoke " + (m.display_name || m.member_short_id)
              + "? Entry stops now, wraps are deleted, epoch rotates for future messages. Already-seen plaintext cannot be erased.")) return;
            revoke.disabled = true;
            try {
              // Rotate in same tap: new epoch wrapped to remaining actives.
              const fresh = await api(base + "/members");
              const newSecret = randomSecret();
              const wraps = [];
              for (const other of fresh.members.filter((x) => x.status === "active" && x.member_id !== m.member_id)) {
                wraps.push({ member_id: other.member_id,
                  wrapped_epoch_envelope: await window.OwnerzChannelRecovery.sealEpochFor(
                    other.public_key, newSecret, CHANNEL_ID, fresh.current_epoch + 1) });
              }
              const out = await api(base + "/members/" + m.member_id + "/revoke", { rotation_wraps: wraps });
              sessionStorage.setItem("ownerz-epoch-" + CHANNEL_ID, newSecret);
              say(out.next_step + " " + out.honest_limit);
              refreshMembers(); refreshQueue();
            } catch (e) { say(e.message); revoke.disabled = false; }
          });
          row.appendChild(revoke);
        }
        box.appendChild(row);
      }
    } catch { box.textContent = "Members list needs active personal access."; }
  }
  const refreshBtn = $("#refreshMembers");
  if (refreshBtn) refreshBtn.addEventListener("click", () => { refreshQueue(); refreshMembers(); });
  const saveAccessBtn = $("#saveAccessSecretStorage");
  if (saveAccessBtn) saveAccessBtn.addEventListener("click", async () => {
    try {
      const out = await window.OwnerzChannelRecovery.saveToSecretStorage({
        kind: "channel_access", label: "Room access " + CHANNEL_ID.slice(0, 12),
        retention_days: 30,
        payload: { kind: "ownerz_channel_access_v1", channel_id: CHANNEL_ID,
          note: "Personal ACL access descriptor. Entry still requires wallet session + active ACL; revocation applies." },
      });
      say(out.saved ? "Saved in Secret Storage (sealed client-side)." : "Save cancelled; nothing charged.");
    } catch (e) { say(e.message); }
  });
  refreshQueue(); refreshMembers();
})();
`;
