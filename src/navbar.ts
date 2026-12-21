// Layer rule: navbar is product navigation only. Capabilities such as
// payment links and soulbound badges are tools in the /app catalog, never
// navbar items.
// Single shared navbar for every Ownerz route. Identical logo, links and
// sticky glass treatment everywhere; only the active link differs.
export const OWNERZ_REPO_URL = "https://github.com/cxto21/ownerz-mcp";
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
header.brand .credits-pill{min-height:44px;grid-area:credits;justify-self:end;display:inline-flex;align-items:center;gap:7px;flex:none;font-family:"IBM Plex Mono",monospace;font-size:12px;font-weight:700;color:#fff;background:linear-gradient(145deg,rgba(20,220,190,.28),rgba(120,90,255,.28));border:1px solid rgba(20,220,190,.55);border-radius:999px;padding:8px 13px;cursor:pointer;white-space:nowrap}
header.brand .credits-pill.on{display:inline-flex}
header.brand .credits-pill small{color:#b8f5e8;font-weight:600}
header.brand .credits-pill:hover{filter:brightness(1.2)}
@media(max-width:1080px){header.brand{gap:10px;padding:8px 13px}header.brand img{width:148px}header.brand nav.nav a{padding:8px 8px;letter-spacing:.1em}header.brand .credits-pill{padding:8px 11px}}
@media(max-width:860px){header.brand img{width:128px}header.brand nav.nav{justify-content:flex-start;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}header.brand nav.nav::-webkit-scrollbar{display:none}header.brand .credits-pill small{display:none}}
@media(max-width:760px){header.brand{top:8px;grid-template-columns:auto auto;grid-template-areas:"logo credits" "nav nav";row-gap:4px;column-gap:8px;padding:8px 10px 6px;border-radius:16px}header.brand img{width:108px}header.brand nav.nav{justify-content:space-between;overflow-x:auto;scrollbar-width:none}header.brand nav.nav::-webkit-scrollbar{display:none}header.brand nav.nav a{padding:12px 7px;font-size:10px;letter-spacing:.04em;min-height:44px;display:inline-flex;align-items:center}header.brand .credits-pill{padding:10px 10px;font-size:11px;gap:5px;min-height:44px}.wallet-packs a{min-height:44px;display:flex;flex-direction:column;justify-content:center}.net-selector button{min-height:44px}.wallet-x{min-width:44px;min-height:44px}.wallet-more{min-height:44px}}
.wallet-modal{position:fixed;inset:0;z-index:90;display:none;align-items:flex-start;justify-content:flex-end;padding:76px 16px 16px;background:rgba(2,4,18,.55);backdrop-filter:blur(6px)}.wallet-modal.open{display:flex}.wallet-card{width:min(380px,100%);max-height:calc(100dvh - 100px);overflow:auto;background:linear-gradient(160deg,rgba(18,26,72,.96),rgba(7,11,38,.96));border:1px solid rgba(143,216,255,.4);border-radius:20px;padding:20px;color:#eef2ff;box-shadow:0 24px 70px rgba(0,0,0,.5)}.wallet-card h2{margin:0 0 4px;font-size:15px;letter-spacing:.14em;text-transform:uppercase}.wallet-bal{font-size:34px;font-weight:800;margin:8px 0 2px}.wallet-sub{color:#aebadd;font-size:13px}.wallet-packs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0}.wallet-packs a{text-align:center;padding:12px 6px;border-radius:14px;border:1px solid rgba(20,220,190,.5);color:#fff;text-decoration:none;font-weight:700;background:rgba(20,220,190,.12)}.wallet-packs a small{display:block;color:#aebadd;font-weight:500;margin-top:2px}.wallet-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid rgba(143,216,255,.16);font-size:13px}.wallet-history{max-height:264px;overflow:auto}.wallet-more{width:100%;margin-top:8px;padding:8px;border-radius:10px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.08);color:#dbe4ff;cursor:pointer;font-size:12px}.wallet-x{float:right;background:none;border:0;color:#fff;font-size:20px;cursor:pointer;min-width:44px;min-height:44px}/* Long hashes/addresses never overflow their card, on any route. */
code,.mono,.hash,.address{overflow-wrap:anywhere;word-break:break-word}
.card,.table-wrap,td{min-width:0}
.contract-address{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin:10px 0}
.contract-address code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;flex:1 1 220px;min-width:0}
.copy-btn{flex:none;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:7px 12px;border-radius:999px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.10);color:#dbe4ff;cursor:pointer}
.copy-btn:hover{background:rgba(143,216,255,.22)}
header.brand nav.nav a.repo-link{color:#07102e;background:linear-gradient(145deg,#7dffd4,#8fd8ff);border-color:rgba(125,255,212,.8);font-weight:800}
header.brand nav.nav a.repo-link:hover{color:#07102e;filter:brightness(1.08)}
.ownerz-footer{max-width:min(1120px,calc(100% - 36px));margin:56px auto 24px;padding:22px;border:1px solid rgba(125,255,212,.45);border-radius:20px;background:linear-gradient(145deg,rgba(20,220,190,.16),rgba(120,90,255,.16));backdrop-filter:blur(14px);color:#dbe4ff;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.ownerz-footer b{color:#fff}.ownerz-footer p{margin:4px 0 0;color:#b8c3e8;font-size:13.5px;line-height:1.55;max-width:640px}
.ownerz-footer a.repo-cta{flex:none;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:800;color:#07102e;background:linear-gradient(145deg,#7dffd4,#8fd8ff);border-radius:999px;padding:13px 20px;text-decoration:none;box-shadow:0 12px 34px rgba(20,220,190,.28)}
.ownerz-footer a.repo-cta:hover{filter:brightness(1.08)}

header.brand .net-tag{font-family:"IBM Plex Mono",monospace;font-size:9px;letter-spacing:.14em;font-weight:800;border-radius:999px;padding:3px 7px;background:rgba(20,220,190,.25);border:1px solid rgba(20,220,190,.6);color:#b8f5e8}
header.brand .credits-pill.mainnet-view{border-color:rgba(255,197,61,.65);background:linear-gradient(145deg,rgba(255,197,61,.22),rgba(120,90,255,.28))}
header.brand .credits-pill.mainnet-view .net-tag{background:rgba(255,197,61,.25);border-color:rgba(255,197,61,.7);color:#ffe9b0}
.net-selector{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0 4px}
.net-selector button{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.08em;font-weight:800;padding:11px 6px;border-radius:14px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.07);color:#b8c3e8;cursor:pointer;text-transform:uppercase}
.net-selector button[aria-pressed="true"]{background:linear-gradient(145deg,rgba(20,220,190,.35),rgba(120,90,255,.35));border-color:rgba(20,220,190,.7);color:#fff}
.net-selector button small{display:block;font-size:9px;letter-spacing:.12em;margin-top:3px;color:#aebadd;font-weight:600}
.net-balances{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
.net-balance{border:1px solid rgba(143,216,255,.25);border-radius:14px;padding:10px 12px;background:rgba(143,216,255,.05)}
.net-balance b{display:block;font-size:17px;color:#fff;margin-top:2px}
.net-balance span{font-family:"IBM Plex Mono",monospace;font-size:9px;letter-spacing:.14em;font-weight:800;color:#8fd8ff}
.net-balance.mainnet span{color:#ffc53d}
.mainnet-notice{border:1px solid rgba(255,197,61,.55);background:rgba(255,197,61,.10);border-radius:14px;padding:12px 14px;color:#ffe9b0;font-size:13px;line-height:1.55;margin:10px 0}
.mainnet-notice b{color:#fff}
.network-banner{margin:10px 0 0;padding:11px 16px;border:1px solid rgba(255,197,61,.55);border-radius:16px;background:linear-gradient(145deg,rgba(255,197,61,.14),rgba(120,90,255,.14));backdrop-filter:blur(14px);color:#ffe9b0;font-size:13px;line-height:1.5}
.network-banner b{color:#fff}
@media(max-width:760px){.wallet-modal{padding:64px 10px 10px}.wallet-card{padding:16px}.net-selector button{padding:10px 4px;font-size:10px}header.brand .net-tag{padding:2px 5px;font-size:8px}}
`;


const WALLET_HTML = `<button type="button" class="credits-pill" id="creditsPill" aria-haspopup="dialog" title="Ownerz credits wallet and network view"><span class="net-tag" id="netTag">TESTNET</span><span id="creditsBal">125 free credits</span><small id="creditsUsd">testnet</small><span aria-hidden="true">＋</span></button><div class="wallet-modal" id="walletModal" role="dialog" aria-modal="true" aria-label="Credits wallet and network selector"><div class="wallet-card"><button class="wallet-x" id="walletClose" aria-label="Close">×</button><h2>Credits wallet</h2><div class="wallet-bal" id="walletBal">—</div><div class="wallet-sub" id="walletSub">100 credits = $1 · Sepolia testnet</div><div class="wallet-sub" id="walletReserved">Connect a wallet: 100 welcome + 25 trial = 125 free testnet credits. Mainnet balance stays 0 and separate.</div><div class="net-selector" role="group" aria-label="Network view selector"><button type="button" id="netSepolia" aria-pressed="true">Sepolia<small>TESTNET · live</small></button><button type="button" id="netMainnet" aria-pressed="false">Mainnet<small>MAINNET · read-only</small></button></div><div class="net-balances"><div class="net-balance"><span>TESTNET · SEPOLIA</span><b id="balSepolia">— credits</b></div><div class="net-balance mainnet"><span>MAINNET</span><b id="balMainnet">0 credits</b></div></div><div class="mainnet-notice" id="mainnetNotice" hidden><b>Mainnet not open yet.</b> This is a read-only view: no top-up, no execution and no spend on mainnet, and your mainnet balance stays at 0. Your session and credential remain on Sepolia testnet; switching the view never moves credits between networks. When mainnet opens, switching your wallet chain will require a fresh signature before anything can be bought or spent.</div><div class="wallet-packs" id="walletPacks">${[100,500,1000,5000].map(c=>`<a href="/?topup=${c}#topupCredits">${c.toLocaleString()} credits<small>Recharge $${c/100} · public or private STRK20</small></a>`).join("")}</div><h2 style="font-size:12px;margin-top:16px">Recent activity</h2><div id="walletHistory" class="wallet-history"><p class="wallet-sub">Loading…</p></div><h2 style="font-size:12px;margin-top:16px">API keys</h2><p class="wallet-sub" id="walletKeyCount">Loading…</p><p class="wallet-sub"><a href="/developers#agent-access-developers" style="color:#8fd8ff">Manage keys in the API key access panel</a></p></div></div><script>(function(){var pill=document.getElementById('creditsPill'),modal=document.getElementById('walletModal');if(modal&&document.body)document.body.appendChild(modal);function fmt(n){return Number(n||0).toLocaleString()}var view='sepolia';try{view=localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia'}catch(e){}var sepBal=null,mainBal=0,sepReserved=0,sepSpent=0,authed=false;function banner(){var b=document.getElementById('networkBanner');if(view!=='mainnet'){if(b)b.remove();return}if(b)return;b=document.createElement('div');b.className='network-banner';b.id='networkBanner';b.setAttribute('role','status');b.innerHTML='<b>Mainnet not open yet — read-only view.</b> Balance 0 credits. No top-up, no execution, no spend. Your session stays on Sepolia testnet; switching back shows your testnet balance. When mainnet opens, a wallet chain switch will require a fresh signature.';var h=document.querySelector('header.brand');if(h&&h.parentNode)h.parentNode.insertBefore(b,h.nextSibling)}function render(){var main=view==='mainnet';document.body&&document.body.setAttribute('data-network-view',view);pill.classList.toggle('mainnet-view',main);document.getElementById('netTag').textContent=main?'MAINNET':'TESTNET';document.getElementById('netSepolia').setAttribute('aria-pressed',String(!main));document.getElementById('netMainnet').setAttribute('aria-pressed',String(main));document.getElementById('mainnetNotice').hidden=!main;document.getElementById('walletPacks').style.display=main?'none':'';document.getElementById('balSepolia').textContent=sepBal===null?'— credits':fmt(sepBal)+' credits';document.getElementById('balMainnet').textContent=fmt(mainBal)+' credits';document.getElementById('walletReserved').textContent=authed?('Available '+fmt(sepBal||0)+' · reserved '+fmt(sepReserved)+' · spent '+fmt(sepSpent)+' testnet credits. Reserved credits are held by running jobs and settle or refund exactly once. Mainnet stays 0, never summed.'):'Connect a wallet: 100 welcome + 25 trial = 125 free testnet credits. Mainnet balance stays 0 and separate.';if(!authed&&!main){document.getElementById('creditsBal').textContent='125 free credits';document.getElementById('creditsUsd').textContent='testnet';document.getElementById('walletBal').textContent='125 free credits';document.getElementById('walletSub').textContent='Sepolia testnet · connect a wallet to claim · 100 credits = $1'}else if(main){document.getElementById('creditsBal').textContent=fmt(mainBal)+' credits';document.getElementById('creditsUsd').textContent='read-only';document.getElementById('walletBal').textContent=fmt(mainBal)+' credits';document.getElementById('walletSub').textContent='Mainnet · not open yet · read-only view'}else if(sepBal!==null){document.getElementById('creditsBal').textContent=fmt(sepBal)+' credits';document.getElementById('creditsUsd').textContent='≈ $'+(sepBal/100).toFixed(2);document.getElementById('walletBal').textContent=fmt(sepBal)+' credits';document.getElementById('walletSub').textContent='≈ $'+(sepBal/100).toFixed(2)+' · 100 credits = $1 · Sepolia testnet'}banner()}function setView(v){view=v;try{localStorage.setItem('ownerz_network_view',v)}catch(e){}render()}document.getElementById('netSepolia').addEventListener('click',function(){setView('sepolia')});document.getElementById('netMainnet').addEventListener('click',function(){setView('mainnet')});async function refresh(){try{var r=await fetch('/api/session',{credentials:'same-origin'});var d=await r.json();if(!d.authenticated){authed=false;sepBal=null;pill.classList.remove('on');render();return}authed=true;sepBal=d.available_credits;if(d.balances){if(d.balances['starknet-sepolia']){sepBal=d.balances['starknet-sepolia'].available_credits;sepReserved=d.balances['starknet-sepolia'].reserved_credits||0;sepSpent=d.balances['starknet-sepolia'].spent_credits||0}if(d.balances['starknet-mainnet'])mainBal=d.balances['starknet-mainnet'].available_credits}pill.classList.add('on');render()}catch(e){render()}}var actCursor=null,actShown=0;
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function actRow(x){var a=Number(x.amount_credits||0);var when=x.created_at?new Date(x.created_at*1000).toLocaleDateString():'';return '<div class="wallet-row"><span>'+esc(x.label||x.kind||'activity')+(when?' <small style="color:#aebadd">'+when+'</small>':'')+'</span><b>'+(a>0?'+':'')+a+' cr</b></div>'}
async function loadActivity(more){try{var url='/api/activity?limit=8'+(more&&actCursor?'&cursor='+encodeURIComponent(actCursor):'');var j=await (await fetch(url,{credentials:'same-origin'})).json();var items=j.activity||[];actCursor=j.next_cursor||null;var box=document.getElementById('walletHistory');if(!more){actShown=0;box.innerHTML=''}actShown+=items.length;box.insertAdjacentHTML('beforeend',items.map(actRow).join('')||(more?'':'<p class="wallet-sub">No activity yet.</p>'));var btn=document.getElementById('walletMore');if(btn)btn.remove();if(actCursor&&actShown<40){box.insertAdjacentHTML('afterend','<button type="button" class="wallet-more" id="walletMore">Show more activity</button>');document.getElementById('walletMore').addEventListener('click',function(){loadActivity(true)})}}catch(e){if(!more)document.getElementById('walletHistory').innerHTML='<p class="wallet-sub">History unavailable.</p>'}}
async function load(){actCursor=null;loadActivity(false);try{var k=await (await fetch('/api/keys',{credentials:'same-origin'})).json();var keys=k.api_keys||[];var active=keys.filter(function(x){return x.status==='active'}).length;document.getElementById('walletKeyCount').textContent=active+' active API key'+(active===1?'':'s')+' · existing keys stay masked (hash only).'}catch(e){document.getElementById('walletKeyCount').textContent='Key count unavailable.'}}
pill.addEventListener('click',function(){modal.classList.add('open');refresh();load()});document.getElementById('walletClose').addEventListener('click',function(){modal.classList.remove('open')});modal.addEventListener('click',function(e){if(e.target===modal)modal.classList.remove('open')});document.addEventListener('keydown',function(e){if(e.key==='Escape')modal.classList.remove('open')});window.addEventListener('ownerz:balance',refresh);window.addEventListener('focus',refresh);setInterval(refresh,15000);render();refresh();})();</script>`;

const DEFAULT_LOGO_URL = "/assets/ownerz_logotype.webp?v=0.16.0";

// The logo URL is the only caller-supplied value interpolated into
// markup here. Bound it and attribute-escape it so a hostile or
// misconfigured value cannot break out of the src attribute; valid
// asset URLs render identically.
function safeLogoUrl(value: string): string {
  if (!value || value.length > 2048 || /[\s<>"'`\\\u0000-\u001f\u007f]/.test(value)) return DEFAULT_LOGO_URL;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : DEFAULT_LOGO_URL;
  } catch {
    return DEFAULT_LOGO_URL;
  }
}

export function navbarHtml(activePath: string, logoUrl = DEFAULT_LOGO_URL): string {
  const links = NAVBAR_LINKS.map(([href, label]) =>
    `<a href="${href}"${href === activePath ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  const src = safeLogoUrl(logoUrl).replaceAll("&", "&amp;");
  return `<header class="brand"><a class="brand-logo" href="/" aria-label="Ownerz home"><img src="${src}" width="900" height="324" alt="Ownerz"></a><nav class="nav" aria-label="Ownerz">${links}<a class="repo-link" href="${OWNERZ_REPO_URL}" target="_blank" rel="noopener noreferrer" title="Read the Ownerz source on GitHub (source-available, not MIT)">GitHub ↗</a></nav>${WALLET_HTML}</header>`;
}

export const COPY_SCRIPT = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard&&navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1600)}).catch(function(){})});</script>`;

// Shared prominent source footer: the code is readable on purpose.
// Source-available under the Ownerz Source-Available License 1.0,
// explicitly not MIT / not OSI open source.
export function footerHtml(): string {
  return `<footer class="ownerz-footer"><div><b>Read the code.</b><p>Ownerz is source-available on GitHub for transparency and security audit — Ownerz Source-Available License 1.0, not MIT. Commercial use, hosting, copying or rebranding needs an explicit licence.</p></div><a class="repo-cta" href="${OWNERZ_REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub repo ↗</a></footer>`;
}
