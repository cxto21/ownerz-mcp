import { pageShell } from "./payment-links";
import { listingAgeReputation } from "./paid-file-unlock";
import { OwnerzError, type Env } from "./types";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface MarketplaceOptions {
  sort?: string; minAgeDays?: number; minReputation?: number; badge?: string;
}

const SORTS = ["newest", "oldest", "reputation", "sales", "ending_soon"] as const;

export async function listMarketplace(
  env: Env, query: string, network: string, options: MarketplaceOptions = {},
) {
  const q = query.trim().slice(0, 128).toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const sort = (SORTS as readonly string[]).includes(String(options.sort))
    ? String(options.sort) : "newest";
  const minAgeDays = Math.max(0, Math.min(3650,
    Math.floor(Number(options.minAgeDays ?? 0)) || 0));
  const minReputation = Math.max(0, Math.min(100,
    Math.floor(Number(options.minReputation ?? 0)) || 0));
  const badge = ["New listing", "Seasoned listing", "Established listing", "Veteran listing"]
    .includes(String(options.badge)) ? String(options.badge) : "";
  const rows = await env.DB.prepare(
    `SELECT u.id,u.title,u.description,u.preview_text,u.license_terms,
            u.file_sha256,u.plaintext_size,u.expires_at,u.visibility,
            u.sale_mode,u.commission_bps,u.created_at,u.listed_at,
            u.sales_count,u.dispute_status,
            (SELECT COUNT(*) FROM marketplace_disputes d WHERE d.unlock_id = u.id)
              AS dispute_count,
            l.currency,l.amount_atomic
       FROM paid_file_unlocks u
       JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.visibility = 'listed' AND u.network = ? AND u.expires_at > ?
        AND l.status = 'active'
      ORDER BY COALESCE(u.listed_at, u.created_at) DESC LIMIT 100`,
  ).bind(network, now).all<Record<string, unknown>>();
  let items = rows.results.map((r) => {
    const reputation = listingAgeReputation({
      listedAt: r.listed_at, createdAt: r.created_at,
      salesCount: r.sales_count, disputeCount: r.dispute_count,
      disputeStatus: r.dispute_status,
    }, now);
    return {
      id: r.id, url: `/unlock/${r.id}`, title: r.title,
      description: r.description, preview: r.preview_text,
      license_terms: r.license_terms, file_sha256: r.file_sha256,
      size_bytes: r.plaintext_size, expires_at: r.expires_at,
      visibility: r.visibility, sale_mode: r.sale_mode,
      ...reputation,
      commission_percent: network === "starknet-sepolia" ? null : 0,
      commission_note: network === "starknet-sepolia"
        ? "2.1% split only on Sepolia CheckoutV3 marketplace orders; legacy single-buyer checkout pays the seller 100%."
        : "No Ownerz commission on mainnet legacy checkout; the seller receives 100% via escrow.",
      currency: r.currency, amount_atomic: r.amount_atomic,
    };
  });
  items = items.filter((i) =>
    (!q || JSON.stringify(i).toLowerCase().includes(q))
    && i.age_days >= minAgeDays
    && i.reputation_score >= minReputation
    && (!badge || i.age_badge === badge));
  const by: Record<string, (a: typeof items[number], b: typeof items[number]) => number> = {
    newest: (a, b) => b.listed_at - a.listed_at,
    oldest: (a, b) => a.listed_at - b.listed_at,
    reputation: (a, b) => b.reputation_score - a.reputation_score
      || b.sales_count - a.sales_count || a.listed_at - b.listed_at,
    sales: (a, b) => b.sales_count - a.sales_count
      || b.reputation_score - a.reputation_score,
    ending_soon: (a, b) => Number(a.expires_at) - Number(b.expires_at),
  };
  items.sort(by[sort]);
  items = items.slice(0, 50);
  return {
    items, count: items.length, network, sort,
    filters: { min_age_days: minAgeDays, min_reputation: minReputation, badge: badge || null },
    reputation_formula: "20 + age up to 40 + sales up to 40 - 20/dispute (0-100); extensions preserve listed_at.",
  };
}

export async function marketplacePage(
  env: Env, origin: string, query: string, network: string,
  options: MarketplaceOptions = {},
) {
  const data = await listMarketplace(env, query, network, options)
    .catch(() => ({ items: [], count: 0, network, sort: "newest",
      filters: { min_age_days: 0, min_reputation: 0, badge: null },
      reputation_formula: "" }));
  const cards = data.items.map((i: any) => `<article class="card">
    <p class="tag">${esc(i.sale_mode)} · ${esc(i.visibility)} · ${esc(i.age_badge)}</p>
    <h2>${esc(i.title)}</h2><p>${esc(i.preview || i.description || "Preview available from seller.")}</p>
    <p class="small">Listed since ${esc(String(i.listed_since).slice(0, 10))} · ${esc(i.age_days)} days · reputation ${esc(i.reputation_score)}/100 · ${esc(i.sales_count)} sales · ${esc(i.dispute_count)} disputes</p>
    <p class="small">SHA-256<br><code>${esc(i.file_sha256 || "not declared")}</code></p>
    <p class="small">License: ${esc(i.license_terms || "Seller terms at purchase")} · ${esc(i.commission_note)}</p>
    <a class="button" href="${esc(i.url)}">Open listing</a></article>`).join("");
  const selected = (value: string, current: unknown) =>
    String(current ?? "") === value ? " selected" : "";
  const body = `<main><p class="tag">// Marketplace</p>
  <h1>Creator files, licensed.</h1>
  <p class="lede">Listed previews are public. Unlisted and private listings open by link or password only.</p>
  <form class="mp-search" method="get">
    <input name="q" value="${esc(query)}" placeholder="Search title or SHA-256" aria-label="Search marketplace">
    <select name="sort" aria-label="Sort listings">
      <option value="newest"${selected("newest", data.sort)}>Newest</option>
      <option value="oldest"${selected("oldest", data.sort)}>Oldest</option>
      <option value="reputation"${selected("reputation", data.sort)}>Reputation</option>
      <option value="sales"${selected("sales", data.sort)}>Most sales</option>
      <option value="ending_soon"${selected("ending_soon", data.sort)}>Ending soon</option>
    </select>
    <select name="min_age_days" aria-label="Minimum listing age">
      <option value="0"${selected("0", data.filters.min_age_days)}>Any age</option>
      <option value="7"${selected("7", data.filters.min_age_days)}>7+ days</option>
      <option value="30"${selected("30", data.filters.min_age_days)}>30+ days</option>
      <option value="90"${selected("90", data.filters.min_age_days)}>90+ days</option>
    </select>
    <select name="min_reputation" aria-label="Minimum reputation">
      <option value="0"${selected("0", data.filters.min_reputation)}>Any reputation</option>
      <option value="40"${selected("40", data.filters.min_reputation)}>40+</option>
      <option value="60"${selected("60", data.filters.min_reputation)}>60+</option>
      <option value="80"${selected("80", data.filters.min_reputation)}>80+</option>
    </select>
    <button>Search</button>
  </form>
  <section class="grid">${cards || '<article class="card"><h2>No listed files yet</h2><p>Create a paid file unlock and choose Listed.</p><a class="button" href="/app?tool=paid_file_unlock">Create listing</a></article>'}</section>
  <section class="card" id="yourListings"><h2>Your listings</h2>
    <p class="small" id="yourListingsStatus">Extend before expiry: added size × time + listed premium; listed since preserved.</p>
    <div id="yourListingsList"></div>
  </section>
  <p class="small">Extend +1/+7/+30 days before expiry (90-day cap); listed since preserved. Reputation: ${esc(data.reputation_formula)} Commission: 2.1% only on Sepolia CheckoutV3 marketplace orders; legacy and mainnet checkouts pay the seller 100% via escrow, no Ownerz commission. Dispute window 48 hours on CheckoutV3 orders; report with hash and listing URL.</p></main>
  <style>main{max-width:1180px;margin:auto;padding:24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;margin:20px 0}.card{border:1px solid rgba(112,145,255,.35);padding:18px;background:rgba(5,8,18,.55)}.mp-search{display:flex;gap:10px;align-items:stretch;flex-wrap:wrap}.mp-search input{flex:1 1 auto;min-width:0;width:auto;margin:0;padding:13px;background:#050812;color:#fff;border:1px solid #445}.mp-search select{flex:0 1 170px;width:auto;margin:0;padding:13px;background:#050812;color:#fff;border:1px solid #445}.mp-search button{flex:none;width:auto;margin:0}.mp-search button,.card .button,.extend-btn{display:inline-block;padding:13px 18px;background:#eef3ff;color:#050812;border:0;text-decoration:none;font-weight:700;cursor:pointer;min-height:44px}.extend-btn{margin:6px 6px 0 0;padding:10px 14px}.extend-btn:disabled{opacity:.5;cursor:not-allowed}.own-row{border-top:1px solid rgba(112,145,255,.25);padding:14px 0}@media(max-width:560px){.mp-search{flex-direction:column}.mp-search button,.mp-search select{width:100%;flex:none}}.tag{letter-spacing:.25em;text-transform:uppercase;color:#9db4ff}.small{font-size:13px;overflow-wrap:anywhere}</style>
  <script>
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
  </script>`;
  return pageShell("Marketplace", "/marketplace", body);
}

export async function reportMarketplaceDispute(
  env: Env, id: string, input: Record<string, unknown>,
) {
  if (!/^unlock_[a-f0-9]{32}$/.test(id)) {
    throw new OwnerzError("not_found", "Listing not found", 404);
  }
  const reason = String(input.reason ?? "").slice(0, 500);
  if (reason.length < 8) throw new OwnerzError("invalid_input", "reason is required");
  const until = Math.floor(Date.now() / 1000) + 48 * 3600;
  const r = await env.DB.prepare(
    "UPDATE paid_file_unlocks SET dispute_status='reported',dispute_until=? WHERE id=?",
  ).bind(until, id).run();
  if (!r.meta.changes) throw new OwnerzError("not_found", "Listing not found", 404);
  return {
    status: "dispute_reported", dispute_until: until,
    note: "Payout release is held for review. Send hash and listing URL only, never file or keys.",
  };
}
