import { pageShell } from "./payment-links";
import { listingAgeReputation } from "./paid-file-unlock";
import { OwnerzError, type Env } from "./types";
import { ACCEPTED_ASSETS_NOTE, storedAcceptedAssets } from "./accepted-assets";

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
            l.currency,l.accepted_assets,l.credits AS link_credits,l.amount_atomic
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
        ? "2.1% only on Sepolia CheckoutV3 orders; legacy pays seller 100%."
        : "No mainnet commission; seller receives 100% via escrow.",
      currency: r.currency, amount_atomic: r.amount_atomic,
      accepted_assets: storedAcceptedAssets(r.accepted_assets, r.currency),
      price_usd: Number(r.link_credits) / 100,
      price_display: r.amount_atomic
        ? `${String(r.amount_atomic)} atomic ${String(r.currency)}`
        : `$${(Number(r.link_credits) / 100).toFixed(2)} USD · pay in ${storedAcceptedAssets(r.accepted_assets, r.currency).join(" or ")}`,
      accepted_assets_note: ACCEPTED_ASSETS_NOTE,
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
    <p class="small"><strong>${esc(i.price_display)}</strong> · exact token amount quoted before signing</p>
    <p class="small">License: ${esc(i.license_terms || "Seller terms at purchase")} · ${esc(i.commission_note)}</p>
    <a class="button" href="${esc(i.url)}">Open listing</a></article>`).join("");
  const selected = (value: string, current: unknown) =>
    String(current ?? "") === value ? " selected" : "";
  const body = `<main><p class="tag">// Marketplace</p>
  <h1>Creator files, licensed.</h1>
  <p class="lede">Listed previews public; unlisted/private by link or password.</p>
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
  <section class="grid">${cards || '<article class="card"><h2>No listed files yet</h2><p>Create a paid file unlock and choose Listed.</p><a class="button" href="/?tool=paid_file_unlock#catalog">Create listing</a></article>'}</section>
  <section class="card" id="yourListings"><h2>Your listings</h2>
    <p class="small" id="yourListingsStatus">Extend before expiry: added size × time + listed premium; listed since preserved.</p>
    <div id="yourListingsList"></div>
  </section>
  <p class="small">Extend +1/+7/+30 days before expiry (90-day cap); listed since preserved. Reputation: ${esc(data.reputation_formula)} Commission: 2.1% only Sepolia CheckoutV3; otherwise seller 100%. Disputes: 48h, hash + URL.</p></main>

  <script src="/assets/marketplace-extend.js?v=0.33.1" defer></script>`;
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
