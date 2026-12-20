// Layer rule: navbar is product navigation only. Capabilities such as
// payment links and soulbound badges are tools in the /app catalog, never
// navbar items.
// Single shared navbar for every Ownerz route. Identical logo, links and
// sticky glass treatment everywhere; only the active link differs.
export const NAVBAR_LINKS = [
  ["/", "Home"],
  ["/app", "App"],
  ["/pricing", "Pricing"],
  ["/developers", "Developers"],
  ["/status", "Status"],
  ["/support", "Support"],
] as const;

export const NAVBAR_CSS = `
header.brand{position:sticky;top:10px;z-index:60;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"logo nav credits";align-items:center;gap:14px;padding:9px 16px;border:1px solid rgba(143,216,255,.38);border-radius:18px;background:linear-gradient(145deg,rgba(16,24,68,.52),rgba(6,10,34,.42));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,242,255,.16)}
header.brand .brand-logo{grid-area:logo;display:flex;align-items:center;flex:none;min-width:0}
header.brand img{width:168px;max-width:none;height:auto;object-fit:contain}
header.brand nav.nav{grid-area:nav;display:flex;align-items:center;justify-content:center;gap:2px;flex-wrap:nowrap;min-width:0}
header.brand nav.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.13em;text-transform:uppercase;color:#b8c3e8;text-decoration:none;font-weight:600;border-radius:999px;padding:9px 10px;border:1px solid transparent;white-space:nowrap}
header.brand nav.nav a:hover,header.brand nav.nav a[aria-current="page"]{background:rgba(143,216,255,.14);border-color:rgba(143,216,255,.35);color:#fff}
header.brand .credits-pill{grid-area:credits;justify-self:end;display:none;align-items:center;gap:7px;flex:none;font-family:"IBM Plex Mono",monospace;font-size:12px;font-weight:700;color:#fff;background:linear-gradient(145deg,rgba(20,220,190,.28),rgba(120,90,255,.28));border:1px solid rgba(20,220,190,.55);border-radius:999px;padding:8px 13px;cursor:pointer;white-space:nowrap}
header.brand .credits-pill.on{display:inline-flex}
header.brand .credits-pill small{color:#b8f5e8;font-weight:600}
header.brand .credits-pill:hover{filter:brightness(1.2)}
@media(max-width:1080px){header.brand{gap:10px;padding:8px 13px}header.brand img{width:148px}header.brand nav.nav a{padding:8px 8px;letter-spacing:.1em}header.brand .credits-pill{padding:8px 11px}}
@media(max-width:860px){header.brand img{width:128px}header.brand nav.nav{justify-content:flex-start;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}header.brand nav.nav::-webkit-scrollbar{display:none}header.brand .credits-pill small{display:none}}
@media(max-width:760px){header.brand{top:8px;grid-template-columns:auto auto;grid-template-areas:"logo credits" "nav nav";row-gap:6px;column-gap:8px;padding:8px 12px 7px;border-radius:16px}header.brand img{width:118px}header.brand nav.nav{justify-content:space-between;overflow:visible}header.brand nav.nav a{padding:6px 5px;font-size:9.5px;letter-spacing:.05em}header.brand .credits-pill{padding:7px 10px;font-size:11px;gap:5px}}
.wallet-modal{position:fixed;inset:0;z-index:90;display:none;align-items:flex-start;justify-content:flex-end;padding:76px 16px 16px;background:rgba(2,4,18,.55);backdrop-filter:blur(6px)}.wallet-modal.open{display:flex}.wallet-card{width:min(380px,100%);max-height:calc(100dvh - 100px);overflow:auto;background:linear-gradient(160deg,rgba(18,26,72,.96),rgba(7,11,38,.96));border:1px solid rgba(143,216,255,.4);border-radius:20px;padding:20px;color:#eef2ff;box-shadow:0 24px 70px rgba(0,0,0,.5)}.wallet-card h2{margin:0 0 4px;font-size:15px;letter-spacing:.14em;text-transform:uppercase}.wallet-bal{font-size:34px;font-weight:800;margin:8px 0 2px}.wallet-sub{color:#aebadd;font-size:13px}.wallet-packs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0}.wallet-packs a{text-align:center;padding:12px 6px;border-radius:14px;border:1px solid rgba(20,220,190,.5);color:#fff;text-decoration:none;font-weight:700;background:rgba(20,220,190,.12)}.wallet-packs a small{display:block;color:#aebadd;font-weight:500;margin-top:2px}.wallet-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid rgba(143,216,255,.16);font-size:13px}.wallet-history{max-height:264px;overflow:auto}.wallet-more{width:100%;margin-top:8px;padding:8px;border-radius:10px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.08);color:#dbe4ff;cursor:pointer;font-size:12px}.wallet-x{float:right;background:none;border:0;color:#fff;font-size:20px;cursor:pointer}/* Long hashes/addresses never overflow their card, on any route. */
code,.mono,.hash,.address{overflow-wrap:anywhere;word-break:break-word}
.card,.table-wrap,td{min-width:0}
.contract-address{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin:10px 0}
.contract-address code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;flex:1 1 220px;min-width:0}
.copy-btn{flex:none;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:7px 12px;border-radius:999px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.10);color:#dbe4ff;cursor:pointer}
.copy-btn:hover{background:rgba(143,216,255,.22)}
`;


const WALLET_HTML = `<button type="button" class="credits-pill" id="creditsPill" aria-haspopup="dialog" title="Ownerz credits wallet"><span id="creditsBal">— credits</span><small id="creditsUsd"></small><span aria-hidden="true">＋</span></button><div class="wallet-modal" id="walletModal" role="dialog" aria-modal="true" aria-label="Credits wallet"><div class="wallet-card"><button class="wallet-x" id="walletClose" aria-label="Close">×</button><h2>Credits wallet</h2><div class="wallet-bal" id="walletBal">—</div><div class="wallet-sub" id="walletSub">100 credits = $1 · Sepolia testnet</div><div class="wallet-packs">${[100,500,1000,5000].map(c=>`<a href="/?topup=${c}#topupCredits">${c.toLocaleString()} credits<small>Recharge $${c/100} · public or private STRK20</small></a>`).join("")}</div><h2 style="font-size:12px;margin-top:16px">Recent activity</h2><div id="walletHistory" class="wallet-history"><p class="wallet-sub">Loading…</p></div><h2 style="font-size:12px;margin-top:16px">API keys</h2><div id="walletKeys"><p class="wallet-sub">Loading…</p></div></div></div><script>(function(){var pill=document.getElementById('creditsPill'),modal=document.getElementById('walletModal');function fmt(n){return Number(n||0).toLocaleString()}async function refresh(){try{var r=await fetch('/api/session',{credentials:'same-origin'});var d=await r.json();if(!d.authenticated){pill.classList.remove('on');return}var b=d.available_credits;pill.classList.add('on');document.getElementById('creditsBal').textContent=fmt(b)+' credits';document.getElementById('creditsUsd').textContent='≈ $'+(b/100).toFixed(2);document.getElementById('walletBal').textContent=fmt(b)+' credits';document.getElementById('walletSub').textContent='≈ $'+(b/100).toFixed(2)+' · 100 credits = $1 · Sepolia testnet';}catch(e){}}var actCursor=null,actShown=0;
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function actRow(x){var a=Number(x.amount_credits||0);var when=x.created_at?new Date(x.created_at*1000).toLocaleDateString():'';return '<div class="wallet-row"><span>'+esc(x.label||x.kind||'activity')+(when?' <small style="color:#aebadd">'+when+'</small>':'')+'</span><b>'+(a>0?'+':'')+a+' cr</b></div>'}
async function loadActivity(more){try{var url='/api/activity?limit=8'+(more&&actCursor?'&cursor='+encodeURIComponent(actCursor):'');var j=await (await fetch(url,{credentials:'same-origin'})).json();var items=j.activity||[];actCursor=j.next_cursor||null;var box=document.getElementById('walletHistory');if(!more){actShown=0;box.innerHTML=''}actShown+=items.length;box.insertAdjacentHTML('beforeend',items.map(actRow).join('')||(more?'':'<p class="wallet-sub">No activity yet.</p>'));var btn=document.getElementById('walletMore');if(btn)btn.remove();if(actCursor&&actShown<40){box.insertAdjacentHTML('afterend','<button type="button" class="wallet-more" id="walletMore">Show more activity</button>');document.getElementById('walletMore').addEventListener('click',function(){loadActivity(true)})}}catch(e){if(!more)document.getElementById('walletHistory').innerHTML='<p class="wallet-sub">History unavailable.</p>'}}
async function load(){actCursor=null;loadActivity(false);try{var k=await (await fetch('/api/keys',{credentials:'same-origin'})).json();var keys=k.api_keys||k.keys||k.items||[];document.getElementById('walletKeys').innerHTML=keys.length?keys.slice(0,5).map(function(x){return '<div class="wallet-row"><span>'+esc(String(x.key_prefix||'ownerz_').slice(0,11))+'…</span><b>'+(x.status||(x.revoked_at?'revoked':'active'))+'</b></div>'}).join('')+(keys.length>5?'<p class="wallet-sub">+'+(keys.length-5)+' more keys</p>':''):'<p class="wallet-sub">No keys yet.</p>'}catch(e){}}
pill.addEventListener('click',function(){modal.classList.add('open');refresh();load()});document.getElementById('walletClose').addEventListener('click',function(){modal.classList.remove('open')});modal.addEventListener('click',function(e){if(e.target===modal)modal.classList.remove('open')});document.addEventListener('keydown',function(e){if(e.key==='Escape')modal.classList.remove('open')});window.addEventListener('ownerz:balance',refresh);window.addEventListener('focus',refresh);setInterval(refresh,15000);refresh();})();</script>`;

export function navbarHtml(activePath: string, logoUrl = "/assets/ownerz_logotype.webp?v=0.16.0"): string {
  const links = NAVBAR_LINKS.map(([href, label]) =>
    `<a href="${href}"${href === activePath ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  return `<header class="brand"><a class="brand-logo" href="/" aria-label="Ownerz home"><img src="${logoUrl}" width="900" height="324" alt="Ownerz"></a><nav class="nav" aria-label="Ownerz">${links}</nav>${WALLET_HTML}</header>`;
}

export const COPY_SCRIPT = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard&&navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1600)}).catch(function(){})});</script>`;
