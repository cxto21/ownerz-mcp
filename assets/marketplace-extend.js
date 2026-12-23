const st=document.createElement("style");st.textContent="main{max-width:1180px;margin:auto;padding:24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;margin:20px 0}.card{border:1px solid rgba(112,145,255,.35);padding:18px;background:rgba(5,8,18,.55)}.mp-search{display:flex;gap:10px;align-items:stretch;flex-wrap:wrap}.mp-search input{flex:1 1 auto;min-width:0;width:auto;margin:0;padding:13px;background:#050812;color:#fff;border:1px solid #445}.mp-search select{flex:0 1 170px;width:auto;margin:0;padding:13px;background:#050812;color:#fff;border:1px solid #445}.mp-search button{flex:none;width:auto;margin:0}.mp-search button,.card .button,.extend-btn{display:inline-block;padding:13px 18px;background:#eef3ff;color:#050812;border:0;text-decoration:none;font-weight:700;cursor:pointer;min-height:44px}.extend-btn{margin:6px 6px 0 0;padding:10px 14px}.extend-btn:disabled{opacity:.5;cursor:not-allowed}.own-row{border-top:1px solid rgba(112,145,255,.25);padding:14px 0}@media(max-width:560px){.mp-search{flex-direction:column}.mp-search button,.mp-search select{width:100%;flex:none}}.tag{letter-spacing:.25em;text-transform:uppercase;color:#9db4ff}.small{font-size:13px;overflow-wrap:anywhere}";document.head.append(st);
  (() => {
    const status = document.querySelector("#yourListingsStatus");
    const list = document.querySelector("#yourListingsList");
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    async function load() {
      const r = await fetch("/api/paid-file-unlocks", { headers: { "x-ownerz-csrf": "1" } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { status.textContent = "Connect your wallet first to see and extend your listings."; return; }
      const items = (d.paid_file_unlocks || []).slice(0, 20);
      status.textContent = items.length ? "Extend before expiry. Price is quoted in credits before you confirm." : "No listings on this account yet.";
      list.innerHTML = items.map((i) => {
        const buttons = (i.extension_options || []).map((o) =>
          '<button type="button" class="extend-btn" data-extend="' + esc(i.unlock_id) + '" data-days="' + o.days + '"' +
          (o.extendable ? "" : " disabled title=\\"" + esc(o.reason || "Not extendable") + "\\"") +
          '>Extend +' + o.days + 'd · ' + o.credits + ' credits</button>').join("");
        return '<div class="own-row"><strong>' + esc(i.title) + '</strong> · ' + esc(i.status) +
          '<br><span class="small">Listed since ' + esc(String(i.listed_since || "").slice(0, 10)) +
          ' · ' + esc(i.age_badge) + ' · reputation ' + esc(i.reputation_score) + '/100' +
          ' · expires ' + esc(new Date(i.expires_at * 1000).toISOString().slice(0, 10)) + '</span><br>' + buttons + '</div>';
      }).join("");
      list.querySelectorAll("[data-extend]").forEach((btn) => btn.addEventListener("click", async () => {
        const days = Number(btn.dataset.days);
        if (!confirm("Extend this listing by " + days + " days? Credits are charged once.")) return;
        btn.disabled = true; status.textContent = "Extending...";
        const key = "extend-" + btn.dataset.extend + "-" + days + "-" + Date.now();
        const r2 = await fetch("/api/marketplace/listings/" + encodeURIComponent(btn.dataset.extend) + "/extend", {
          method: "POST",
          headers: { "content-type": "application/json", "x-ownerz-csrf": "1" },
          body: JSON.stringify({ days, idempotency_key: key }),
        });
        const d2 = await r2.json().catch(() => ({}));
        if (!r2.ok) { status.textContent = d2.detail || d2.error || "Extension failed; no charge was kept."; btn.disabled = false; return; }
        status.textContent = "Extended +" + days + " days for " + d2.credits_charged + " credits. New expiry " +
          new Date(d2.new_expires_at * 1000).toISOString().slice(0, 10) + ". Listed since preserved.";
        load();
      }));
    }
    load().catch(() => { status.textContent = "Could not load your listings."; });
  })();
