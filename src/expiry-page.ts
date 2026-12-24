import { pageShell } from "./payment-links";

// Expiry Center: soonest-first deadlines for the signed-in account on
// the selected network. Metadata only; exact quote before any charge.
export function expiryCenterPage(): string {
  const body = `<main class="card expiry">
<p class="eyebrow">// Expiry Center</p>
<h1>What expires next.</h1>
<p class="small">Soonest first, for your account on the selected network. Extend in place
where it is safe; security windows and hashed terms show the action instead.
Exact credits are quoted before any charge. Purchased credits do not expire;
mainnet trial credits expire 30 days after the grant.</p>
<p id="expiryBanner" class="status" role="status" hidden></p>
<section aria-label="Filters">
<div class="row">
<label>Window<select id="fWindow">
<option value="24h">Next 24 hours</option>
<option value="7d">Next 7 days</option>
<option value="30d" selected>Next 30 days</option>
<option value="all">All</option>
<option value="expired">Expired</option>
</select></label>
<label>Type<select id="fType"><option value="">All types</option></select></label>
<label>Status<select id="fStatus">
<option value="">Any status</option>
<option value="extendable">Extendable</option>
<option value="action_required">Action required</option>
<option value="informational">Informational</option>
<option value="grace">Grace</option>
<option value="expired">Expired</option>
<option value="active">Active</option>
<option value="pending">Pending</option>
</select></label>
<label>Sort<select id="fSort">
<option value="soonest" selected>Soonest first</option>
<option value="latest">Latest first</option>
<option value="size">Largest size</option>
<option value="quote">Lowest quote</option>
</select></label>
<label>Search<input id="fSearch" type="search" maxlength="128" placeholder="Title, type, or id"></label>
<label class="check"><input id="fExtendable" type="checkbox"> Extendable only</label>
<button type="button" id="fApply">Apply filters</button>
</div>
</section>
<p id="expiryStatus" class="status" role="status">Loading deadlines...</p>
<div class="row">
<button type="button" id="bulkQuote" class="secondary" disabled>Quote selected</button>
<button type="button" id="bulkExtend" disabled>Extend selected</button>
<span id="bulkStatus" class="small" role="status"></span>
</div>
<div id="expiryList"></div>
<div class="row">
<button type="button" id="prevPage" class="secondary" disabled>Previous</button>
<span id="pageInfo" class="small"></span>
<button type="button" id="nextPage" class="secondary" disabled>Next</button>
</div>
<p class="small">No email or Telegram reminders are sent from here. This page and the
in-app count are the alert surface until you opt in to another channel.</p>
</main>
<style>
.expiry{max-width:1180px;margin:0 auto}
.expiry .row{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:14px 0}
.expiry label{display:flex;flex-direction:column;gap:6px;font-size:13px}
.expiry label.check{flex-direction:row;align-items:center;padding-bottom:12px}
.expiry select,.expiry input{min-height:44px}
.expiry-item{border:1px solid rgba(91,112,168,.35);padding:16px;margin:12px 0;background:rgba(5,8,18,.55)}
.expiry-item h3{margin:4px 0 8px;font-size:18px;overflow-wrap:anywhere}
.expiry-meta{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.expiry-meta span{border:1px solid rgba(91,112,168,.45);padding:3px 7px}
.expiry-item .urgent{border-color:#e8b34b;color:#ffd98a}
.expiry-item .bad{border-color:#e86a6a;color:#ffb1b1}
.expiry-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-top:12px}
.expiry-actions label{font-size:13px}
@media(max-width:640px){.expiry .row>*{flex:1 1 100%}.expiry-actions>*{flex:1 1 100%}}
</style>
<script src="/assets/expiry.js?v=0.32.98"></script>`;
  return pageShell("Expiry Center", "/expiring", body);
}
