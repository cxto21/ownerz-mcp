import { DESIGN_SYSTEM_CSS } from "./design-system";
import { NETWORK_VIEW_CSS, NETWORK_VIEW_SCRIPT } from "./network-view";
import { DROPDOWN_CSS, DROPDOWN_SCRIPT } from "./dropdown";

// Layer rule: navbar is product navigation only. Capabilities such as
// payment links, soulbound badges, Media Studio, Secret Vault and Blind
// Relay are tools in the home catalog, never navbar or sidebar items.
// The private agent (/agent) and private chats (/chats)
// are conversational workspaces with their own subroutes and sidebar
// entries, so past sessions stay navigable outside the catalog popup.
// Single shared navbar for every Ownerz route. Identical logo, links and
// sticky glass treatment everywhere; only the active link differs.
export const OWNERZ_REPO_URL = "https://github.com/cxto21/ownerz-mcp";
export const NAVBAR_LINKS = [
  ["/", "Home"],
  ["/#catalog", "Catalog"],
  ["/marketplace", "Marketplace"],
  ["/pricing", "Pricing"],
  ["/developers", "Developers"],
  ["/status", "Status"],
  ["/support", "Support"],
] as const;

export const NAVBAR_CSS = `.expiry-badge{display:inline-block;min-width:20px;margin-left:8px;padding:1px 6px;border:1px solid #e8b34b;color:#ffd98a;font-size:11px;line-height:1.5;text-align:center;vertical-align:middle}
header.brand{position:sticky;top:0;z-index:60;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"logo nav credits";align-items:center;gap:14px;padding:9px 16px;border-bottom:1px solid rgba(91,112,168,.18);background:rgba(2,4,10,.92);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
header.brand .brand-logo{grid-area:logo;display:flex;align-items:center;flex:none;min-width:0}
header.brand img{width:168px;max-width:none;height:auto;object-fit:contain}
header.brand nav.nav{grid-area:nav;display:flex;align-items:center;justify-content:center;gap:2px;flex-wrap:nowrap;min-width:0}
header.brand nav.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.13em;text-transform:uppercase;color:#a9b6d9;text-decoration:none;font-weight:600;border-radius:2px;padding:9px 10px;border:1px solid transparent;white-space:nowrap}
header.brand nav.nav a:hover,header.brand nav.nav a[aria-current="page"]{background:rgba(112,145,255,.14);border-color:rgba(112,145,255,.35);color:#fff}
header.brand .credits-pill{min-height:44px;grid-area:credits;justify-self:end;display:inline-flex;align-items:center;gap:7px;flex:none;font-family:"IBM Plex Mono",monospace;font-size:12px;font-weight:700;color:#fff;background:transparent;border:1px solid rgba(91,112,168,.3);border-radius:2px;padding:8px 13px;cursor:pointer;white-space:nowrap}
header.brand .credits-pill.on{display:inline-flex}
header.brand .credits-pill small{color:#d2ddf7;font-weight:600}
header.brand .credits-pill:hover{filter:brightness(1.2)}
@media(max-width:1080px){header.brand{gap:10px;padding:8px 13px}header.brand img{width:148px}header.brand nav.nav a{padding:8px 8px;letter-spacing:.1em}header.brand .credits-pill{padding:8px 11px}}
@media(max-width:860px){header.brand img{width:128px}header.brand nav.nav{justify-content:flex-start;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}header.brand nav.nav::-webkit-scrollbar{display:none}header.brand .credits-pill small{display:none}}
@media(max-width:760px){header.brand{top:8px;grid-template-columns:auto auto;grid-template-areas:"logo credits" "nav nav";row-gap:4px;column-gap:8px;padding:8px 10px 6px;border-radius:2px}header.brand img{width:108px}header.brand nav.nav{justify-content:space-between;overflow:visible;flex-wrap:nowrap;gap:0}header.brand nav.nav a{padding:12px 5px;font-size:9.5px;letter-spacing:.01em;min-height:44px;display:inline-flex;align-items:center}header.brand .credits-pill{padding:10px 10px;font-size:11px;gap:5px;min-height:44px}.wallet-packs a{min-height:44px;display:flex;flex-direction:column;justify-content:center}.net-selector button{min-height:44px}.wallet-x{min-width:44px;min-height:44px}.wallet-more{min-height:44px}}
.wallet-modal{position:fixed;inset:0;z-index:90;display:none;align-items:flex-start;justify-content:flex-end;padding:76px 16px 16px;background:rgba(2,4,10,.55);backdrop-filter:blur(6px)}.wallet-modal.open{display:flex}.wallet-card{width:min(380px,100%);max-height:calc(100dvh - 100px);overflow:auto;background:rgba(5,8,18,.95);border:1px solid rgba(112,145,255,.4);border-radius:2px;padding:20px;color:#eef3ff;box-shadow:0 24px 70px rgba(0,0,0,.5)}.wallet-card h2{margin:0 0 4px;font-size:15px;letter-spacing:.14em;text-transform:uppercase}.wallet-bal{font-size:34px;font-weight:800;margin:8px 0 2px}.wallet-sub{color:#a9b6d9;font-size:13px}.wallet-packs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0}.wallet-packs a{text-align:center;padding:12px 6px;border-radius:2px;border:1px solid rgba(112,145,255,.5);color:#fff;text-decoration:none;font-weight:700;background:rgba(112,145,255,.12)}.wallet-packs a small{display:block;color:#a9b6d9;font-weight:500;margin-top:2px}.wallet-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid rgba(112,145,255,.16);font-size:13px}.wallet-history{max-height:264px;overflow:auto}.wallet-more{width:100%;margin-top:8px;padding:8px;border-radius:2px;border:1px solid rgba(112,145,255,.4);background:rgba(112,145,255,.08);color:#d2ddf7;cursor:pointer;font-size:12px}.wallet-x{float:right;background:none;border:0;color:#fff;font-size:20px;cursor:pointer;min-width:44px;min-height:44px}/* Long hashes/addresses never overflow their card, on any route. */
code,.mono,.hash,.address{overflow-wrap:anywhere;word-break:break-word}
.card,.table-wrap,td{min-width:0}
.contract-address{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin:10px 0}
.contract-address code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;flex:1 1 220px;min-width:0}
.copy-btn{flex:none;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:7px 12px;border-radius:2px;border:1px solid rgba(112,145,255,.4);background:rgba(112,145,255,.10);color:#d2ddf7;cursor:pointer}
.copy-btn:hover{background:rgba(112,145,255,.22)}
header.brand nav.nav a.repo-link{color:#050812;background:rgba(153,176,255,.9);border-color:rgba(112,145,255,.8);font-weight:800}
header.brand nav.nav a.repo-link:hover{color:#050812;filter:brightness(1.08)}
.ownerz-footer{max-width:min(1120px,calc(100% - 36px));margin:56px auto 24px;padding:22px;border:1px solid rgba(112,145,255,.45);border-radius:2px;background:rgba(5,8,18,.45);backdrop-filter:blur(12px);color:#d2ddf7;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.ownerz-footer b{color:#fff}.ownerz-footer p{margin:4px 0 0;color:#a9b6d9;font-size:13.5px;line-height:1.55;max-width:640px}
.ownerz-footer a.repo-cta{flex:none;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:800;color:#050812;background:rgba(153,176,255,.9);border-radius:2px;padding:13px 20px;text-decoration:none;box-shadow:0 0 24px rgba(112,145,255,.15)}
.ownerz-footer a.repo-cta:hover{filter:brightness(1.08)}

header.brand .net-tag{display:inline-flex;align-items:center;gap:5px;font-family:"IBM Plex Mono",monospace;font-size:9px;letter-spacing:.14em;font-weight:800;border-radius:2px;padding:3px 7px;background:rgba(251,191,36,.16);border:1px solid rgba(251,191,36,.65);color:#fbbf24}
header.brand .net-dot{width:7px;height:7px;flex:none;border-radius:50%;background:#fbbf24;box-shadow:0 0 7px rgba(251,191,36,.9)}
header.brand #creditsBal{font-variant-numeric:tabular-nums;min-width:54px;text-align:right}
header.brand .credits-pill.mainnet-view{border-color:rgba(46,230,107,.6);background:linear-gradient(145deg,rgba(46,230,107,.20),rgba(112,145,255,.28))}
header.brand .credits-pill.mainnet-view .net-tag{background:rgba(46,230,107,.16);border-color:rgba(46,230,107,.65);color:#c9ffd9}
header.brand .credits-pill.mainnet-view .net-dot{background:#2ee66b;box-shadow:0 0 7px rgba(46,230,107,.9)}
.net-selector{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0 4px}
.net-selector button{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.08em;font-weight:800;padding:11px 6px;border-radius:2px;border:1px solid rgba(112,145,255,.4);background:rgba(112,145,255,.07);color:#a9b6d9;cursor:pointer;text-transform:uppercase}
.net-selector button[aria-pressed="true"]{background:linear-gradient(145deg,rgba(112,145,255,.35),rgba(112,145,255,.35));border-color:rgba(112,145,255,.7);color:#fff}
.net-selector button small{display:block;font-size:9px;letter-spacing:.12em;margin-top:3px;color:#a9b6d9;font-weight:600}
.net-balances{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
.net-balance{border:1px solid rgba(112,145,255,.25);border-radius:2px;padding:10px 12px;background:rgba(112,145,255,.05)}
.net-balance b{display:block;font-size:17px;color:#fff;margin-top:2px}
.net-balance span{font-family:"IBM Plex Mono",monospace;font-size:9px;letter-spacing:.14em;font-weight:800;color:#99b0ff}
.net-balance.mainnet span{color:#fbbf24}
.mainnet-notice{border:1px solid rgba(251,191,36,.55);background:rgba(251,191,36,.10);border-radius:2px;padding:12px 14px;color:#fbbf24;font-size:13px;line-height:1.55;margin:10px 0}
.mainnet-notice b{color:#fff}
@media(max-width:760px){.wallet-modal{padding:64px 10px 10px}.wallet-card{padding:16px}.net-selector button{padding:10px 4px;font-size:10px}header.brand .net-tag{padding:2px 5px;font-size:8px}}
` + DESIGN_SYSTEM_CSS + NETWORK_VIEW_CSS + DROPDOWN_CSS;

const WALLET_HTML = `<div class="wallet-cluster"><button type="button" class="nav-connect" id="navConnect">Connect wallet</button><button type="button" class="credits-pill" id="creditsPill" aria-haspopup="dialog" aria-label="Credits wallet, Sepolia testnet view" title="Sepolia testnet · 125 free credits for new wallets · mainnet balance separate, never summed. Tap for wallet and network selector."><span class="net-tag"><span class="net-dot" aria-hidden="true"></span><span id="netTag">TESTNET</span></span><span id="creditsBal">125 cr</span><span aria-hidden="true">＋</span></button></div><div class="wallet-modal" id="walletModal" role="dialog" aria-modal="true" aria-label="Credits wallet and network selector"><div class="wallet-card"><button class="wallet-x" id="walletClose" aria-label="Close">×</button><h2>Credits wallet</h2><button type="button" class="nav-connect" id="walletConnectBtn" style="width:100%;margin:10px 0">Connect wallet</button><div class="wallet-bal" id="walletBal">—</div><div class="wallet-sub" id="walletSub">100 credits ≈ ~$1 estimated · Sepolia testnet</div><div class="wallet-sub" id="walletReserved">Connect a wallet: 100 welcome + 25 trial = 125 free testnet credits. Mainnet is open; its balance starts at zero and stays separate.</div><div class="net-selector" role="group" aria-label="Network view selector"><button type="button" id="netSepolia" aria-pressed="true">Sepolia<small>TESTNET · live</small></button><button type="button" id="netMainnet" aria-pressed="false">Mainnet<small>MAINNET · live</small></button></div><div class="wallet-sub" id="walletViewTruth" style="margin-top:8px">Network <b>view</b> only: switching the view does not switch your signed session or move balances. Your session network is shown below; to act on the other network, connect and sign a fresh challenge on that network.</div><div class="wallet-sub" id="walletSessionNet" data-net-exempt="network-selector">Session: not signed in.</div><div class="net-balances"><div class="net-balance" data-net-only="sepolia"><span>TESTNET · SEPOLIA</span><b id="balSepolia">— credits</b></div><div class="net-balance mainnet" data-net-only="mainnet"><span>MAINNET</span><b id="balMainnet">0 credits</b></div></div><div class="mainnet-notice" id="mainnetNotice" hidden><b>Mainnet live.</b> Public top-up open, caps USD 10 / 20 / 200. This pill changes your view only. Switching network asks your wallet to switch chain and sign a fresh challenge for a new session; balances stay separate, never summed. Private STRK20 mainnet status is checked live below.<div id="ownerAction" style="margin-top:10px"></div></div><div class="wallet-packs" id="walletPacks">${[100,500,1000,5000].map(c=>`<a${c===5000?' data-net-only="sepolia"':''} href="/?topup=${c}#topupCredits">${c.toLocaleString()} credits<small>Recharge ~$${c/100} · public or private STRK20</small></a>`).join("")}</div><h2 style="font-size:12px;margin-top:16px">Recent activity</h2><div id="walletHistory" class="wallet-history"><p class="wallet-sub">Loading…</p></div><h2 style="font-size:12px;margin-top:16px">API keys</h2><p class="wallet-sub" id="walletKeyCount">Loading…</p><p class="wallet-sub"><a href="/developers#agent-access-developers" style="color:#99b0ff">Manage keys in the API key access panel</a></p></div></div><script>(function(){var pill=document.getElementById('creditsPill'),modal=document.getElementById('walletModal');if(modal&&document.body)document.body.appendChild(modal);function fmt(n){return Number(n||0).toLocaleString()}var view='sepolia';try{view=localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia'}catch(e){}var sepBal=null,mainBal=0,sepReserved=0,sepSpent=0,authed=false,sessionNet=null;function render(){var main=view==='mainnet';document.body&&document.body.setAttribute('data-network-view',view);pill.classList.toggle('mainnet-view',main);document.getElementById('netTag').textContent=main?'MAINNET':'TESTNET';var _sn=document.getElementById('sideNet');if(_sn)_sn.textContent=main?'MAINNET':'TESTNET';pill.title=main?'Starknet mainnet live · balance separate, never summed. Tap for wallet and network selector.':'Sepolia testnet · balances stay separate, never summed. Tap for wallet and network selector.';pill.setAttribute('aria-label',main?'Credits wallet, mainnet view':'Credits wallet, Sepolia testnet view');document.getElementById('netSepolia').setAttribute('aria-pressed',String(!main));document.getElementById('netMainnet').setAttribute('aria-pressed',String(main));document.getElementById('mainnetNotice').hidden=!main;document.getElementById('walletPacks').style.display='';document.getElementById('balSepolia').textContent=sepBal===null?'— credits':fmt(sepBal)+' credits';document.getElementById('balMainnet').textContent=fmt(mainBal)+' credits';document.getElementById('walletReserved').textContent=authed?(main?('Mainnet balance '+fmt(mainBal)+' credits. Reserved credits settle or refund exactly once.'):('Available '+fmt(sepBal||0)+' · reserved '+fmt(sepReserved)+' · spent '+fmt(sepSpent)+' testnet credits. Reserved credits are held by running jobs and settle or refund exactly once.')):(main?'Connect a wallet to top up mainnet credits with real USDC/STRK. Caps USD 10/20/200.':'Connect a wallet: 100 welcome + 25 trial = 125 free testnet credits.');if(!authed&&!main){document.getElementById('creditsBal').textContent='125 cr';document.getElementById('walletBal').textContent='125 free credits';document.getElementById('walletSub').textContent='Sepolia testnet · connect a wallet to claim · 100 credits ≈ ~$1 estimated'}else if(main){document.getElementById('creditsBal').textContent=fmt(mainBal)+' cr';document.getElementById('walletBal').textContent=fmt(mainBal)+' credits';document.getElementById('walletSub').textContent='Starknet mainnet · 100 credits ≈ ~$1 estimated · caps USD 10/20/200 equivalent'}else if(sepBal!==null){document.getElementById('creditsBal').textContent=fmt(sepBal)+' cr';document.getElementById('walletBal').textContent=fmt(sepBal)+' credits';document.getElementById('walletSub').textContent='~$'+(sepBal/100).toFixed(2)+' · 100 credits ≈ ~$1 estimated · Sepolia testnet'}var _nc=document.getElementById('navConnect');if(_nc)_nc.hidden=authed;var _wc=document.getElementById('walletConnectBtn');if(_wc)_wc.hidden=authed;var _sc=document.getElementById('sideCredits');if(_sc)_sc.textContent=document.getElementById('creditsBal').textContent;var _ws=document.getElementById('walletSessionNet');if(_ws)_ws.textContent=authed?('Session: '+(sessionNet==='starknet-mainnet'?'Starknet mainnet':'Starknet Sepolia testnet')+' · view: '+(main?'mainnet':'Sepolia testnet')+( (sessionNet==='starknet-mainnet')===main?' (view matches session)':' (view differs from session; actions use the session network)')):'Session: not signed in.'}function setView(v){view=v;try{localStorage.setItem('ownerz_network_view',v)}catch(e){}render();window.dispatchEvent(new CustomEvent('ownerz:network',{detail:{view:v}}));refresh();if(v==='mainnet')loadOwnerAction()}window.__ownerzSetNetworkView=setView;
async function loadOwnerAction(){var box=document.getElementById('ownerAction');if(!box)return;try{var d=await (await fetch('/api/mainnet/owner-action')).json();if(d.helper_set){box.innerHTML='<b>Private STRK20 open:</b> helper authorized on-chain.';return}
box.innerHTML='<b>Owner action pending.</b> '+esc(d.plain_sheet)+'<br><span class="mono" style="font-size:11px">escrow '+esc(d.escrow)+'<br>set_helper('+esc(d.helper)+')</span><br><button type="button" id="signSetHelper" style="min-height:44px;margin-top:8px;padding:10px 16px;border-radius:2px;border:1px solid rgba(46,230,107,.7);background:rgba(46,230,107,.18);color:#fff;font-weight:800;cursor:pointer">Sign set_helper (owner only)</button><div id="setHelperStatus" role="status" aria-live="polite" style="display:block;margin-top:8px;padding:10px 12px;border-radius:2px;background:rgba(0,0,0,.28);color:#fff;font-size:13px;line-height:1.5">Ready. Clicking connects your desktop wallet (Ready, Bramble or Xverse), checks it is the escrow owner on Starknet mainnet, then asks it to sign set_helper. No funds move; only gas.</div>';
var btn=document.getElementById('signSetHelper'),st=document.getElementById('setHelperStatus');
function say(t){st.textContent=t}
function norm(a){return '0x'+String(a||'').toLowerCase().replace(/^0x/,'').padStart(64,'0')}
function short(a){a=String(a||'');return a.length>14?a.slice(0,8)+'…'+a.slice(-6):a}
function providers(){var out=[],seen=[];function add(key){var pr=window[key];if(pr&&typeof pr==='object'&&typeof pr.request==='function'&&seen.indexOf(pr)<0){seen.push(pr);out.push({key:key,provider:pr})}}
['starknet_bramble','starknet_argentX','starknet_ready','starknet_xverse','starknet'].forEach(add);
try{Object.getOwnPropertyNames(window).slice(0,4096).forEach(function(k){if(k.indexOf('starknet')===0)add(k)})}catch(e){}
return out.slice(0,8)}
btn.addEventListener('click',async function(){if(btn.disabled)return;btn.disabled=true;var old=btn.textContent;btn.textContent='Working… check your wallet';say('Looking for your desktop Starknet wallet…');
try{
var call={contractAddress:String(d.escrow).toLowerCase(),entrypoint:'set_helper',calldata:[String(d.helper).toLowerCase()]};
// Wallet RPC (wallet_addInvokeTransaction) Call is snake_case per the
// Starknet wallet API spec: contract_address/entry_point. The camelCase
// shape is starknet.js Account.execute input, translated by the library;
// sending it raw to provider.request yields INVALID_REQUEST_PAYLOAD.
var rpcCall={contract_address:call.contractAddress,entry_point:'set_helper',calldata:call.calldata};
var walletName='';
var cands=providers(),chosen=null,seenAddr='';
for(var i=0;i<cands.length;i++){var sel=cands[i].provider.selectedAddress;if(sel&&norm(sel)===norm(d.owner)){chosen=cands[i];seenAddr=sel;break}}
if(!chosen){for(var j=0;j<cands.length;j++){try{say('Connecting '+(cands[j].provider.name||cands[j].key)+' — approve the connection in the extension…');var accts=await cands[j].provider.request({type:'wallet_requestAccounts'});var addr=Array.isArray(accts)?accts[0]:(accts&&accts[0]);if(addr){seenAddr=addr;if(norm(addr)===norm(d.owner)){chosen=cands[j];break}}}catch(e){}}}
if(!chosen){var acct=window.__ownerzConnectedAccount;if(acct&&typeof acct.execute==='function'&&norm(acct.address)===norm(d.owner)){say('Approve set_helper in your wallet…');var tx0=await acct.execute([call]);say('Submitted '+(tx0.transaction_hash||tx0.transactionHash||'')+'. Checking on-chain…');}
else if(!cands.length)throw new Error('No desktop Starknet wallet found. Unlock Ready, Bramble or Xverse, allow this site, reload, then click again.');
else throw new Error('Connected wallet '+(seenAddr?short(seenAddr):'(none)')+' is not the escrow owner '+short(d.owner)+'. Switch account in your wallet to the owner, then click again.');}
else{var pr=chosen.provider;
try{var chain=await pr.request({type:'wallet_requestChainId'});if(String(chain).toLowerCase()!=='0x534e5f4d41494e'&&String(chain)!=='SN_MAIN'){say('Switching your wallet to Starknet mainnet — approve in the extension…');await pr.request({type:'wallet_switchStarknetChain',params:{chainId:'0x534e5f4d41494e'}});chain=await pr.request({type:'wallet_requestChainId'});if(String(chain).toLowerCase()!=='0x534e5f4d41494e'&&String(chain)!=='SN_MAIN')throw new Error('Wallet is not on Starknet mainnet. Switch network in the extension, then click again.')}}catch(e){if(/not on Starknet mainnet/.test(String(e&&e.message||e)))throw e}
say('Owner wallet connected on mainnet. Approve set_helper in '+(pr.name||chosen.key)+' — it moves no funds, only gas…');
walletName=String(pr.name||chosen.key);
var tx=await pr.request({type:'wallet_addInvokeTransaction',params:{calls:[rpcCall]}});
var hash=(tx&&(tx.transaction_hash||tx.transactionHash))||'';
say('Submitted '+(hash?short(hash):'')+'. Checking on-chain…');}
for(var k=0;k<18;k++){await new Promise(function(r){setTimeout(r,5000)});try{var d2=await (await fetch('/api/mainnet/owner-action')).json();if(d2.helper_set){box.innerHTML='<b>Private STRK20 open:</b> helper authorized on-chain.';return}}catch(e){}}
say('Submitted; still confirming on-chain. Reopen this panel in a minute to re-check — do not sign again unless this panel still says pending after confirmation.');btn.disabled=false;btn.textContent=old;
}catch(e){say('Stopped'+(walletName?' ('+walletName+')':'')+': '+String(e&&e.message||e)+' Nothing was signed unless your wallet shows a transaction.');btn.disabled=false;btn.textContent=old}})}catch(e){box.textContent='Owner action status unavailable. Reload and retry.'}}document.getElementById('netSepolia').addEventListener('click',function(){setView('sepolia')});document.getElementById('netMainnet').addEventListener('click',function(){setView('mainnet')});var refreshSeq=0;async function refresh(){var seq=++refreshSeq;try{var r=await fetch('/api/session',{credentials:'same-origin',cache:'no-store'});var d=await r.json();if(seq!==refreshSeq)return;if(!d.authenticated){authed=false;sessionNet=null;sepBal=null;pill.classList.remove('on');render();return}authed=true;sessionNet=d.network||null;sepBal=d.available_credits;if(d.balances){if(d.balances['starknet-sepolia']){sepBal=d.balances['starknet-sepolia'].available_credits;sepReserved=d.balances['starknet-sepolia'].reserved_credits||0;sepSpent=d.balances['starknet-sepolia'].spent_credits||0}if(d.balances['starknet-mainnet'])mainBal=d.balances['starknet-mainnet'].available_credits}pill.classList.add('on');render()}catch(e){render()}}var actCursor=null,actShown=0;
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function actRow(x){var a=Number(x.amount_credits||0);var when=x.created_at?new Date(x.created_at*1000).toLocaleDateString():'';return '<div class="wallet-row"><span>'+esc(x.label||x.kind||'activity')+(when?' <small style="color:#a9b6d9">'+when+'</small>':'')+'</span><b>'+(a>0?'+':'')+a+' cr</b></div>'}
async function loadActivity(more){try{var url='/api/activity?limit=8'+(more&&actCursor?'&cursor='+encodeURIComponent(actCursor):'');var j=await (await fetch(url,{credentials:'same-origin'})).json();var items=j.activity||[];actCursor=j.next_cursor||null;var box=document.getElementById('walletHistory');if(!more){actShown=0;box.innerHTML=''}actShown+=items.length;box.insertAdjacentHTML('beforeend',items.map(actRow).join('')||(more?'':'<p class="wallet-sub">No activity yet.</p>'));var btn=document.getElementById('walletMore');if(btn)btn.remove();if(actCursor&&actShown<40){box.insertAdjacentHTML('afterend','<button type="button" class="wallet-more" id="walletMore">Show more activity</button>');document.getElementById('walletMore').addEventListener('click',function(){loadActivity(true)})}}catch(e){if(!more)document.getElementById('walletHistory').innerHTML='<p class="wallet-sub">History unavailable.</p>'}}
async function load(){actCursor=null;loadActivity(false);try{var k=await (await fetch('/api/keys',{credentials:'same-origin'})).json();var keys=k.api_keys||[];var active=keys.filter(function(x){return x.status==='active'}).length;document.getElementById('walletKeyCount').textContent=active+' active API key'+(active===1?'':'s')+' · existing keys stay masked (hash only).'}catch(e){document.getElementById('walletKeyCount').textContent='Key count unavailable.'}}
pill.addEventListener('click',function(){modal.classList.add('open');refresh();load();if(view==='mainnet')loadOwnerAction()});document.querySelectorAll('.wallet-packs a').forEach(function(link){link.addEventListener('click',function(e){modal.classList.remove('open');var m=/[?&]topup=(\d+)/.exec(link.getAttribute('href')||'');var credits=m?Number(m[1]):100;if(location.pathname==='/'){e.preventDefault();window.dispatchEvent(new CustomEvent('ownerz:topup-pack',{detail:{credits:credits}}))}})});document.getElementById('walletClose').addEventListener('click',function(){modal.classList.remove('open')});modal.addEventListener('click',function(e){if(e.target===modal)modal.classList.remove('open')});document.addEventListener('keydown',function(e){if(e.key==='Escape')modal.classList.remove('open')});window.addEventListener('ownerz:balance',refresh);window.addEventListener('ownerz:session',refresh);window.__ownerzRefreshBalance=refresh;window.addEventListener('focus',refresh);setInterval(refresh,15000);function doConnect(){var b=document.getElementById('connect')||document.getElementById('connectWallet');if(b){modal.classList.remove('open');b.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(function(){b.click()},350)}else location.href='/?connect=1#walletPanel'}
['navConnect','walletConnectBtn'].forEach(function(id){var el=document.getElementById(id);if(el)el.addEventListener('click',doConnect)});
if(/[?&]connect=1/.test(location.search))setTimeout(doConnect,900);
render();refresh();if(view==='mainnet')loadOwnerAction();})();</script>`;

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

const SIDEBAR_LINKS = [
  ["/#catalog", "Catalog"],
  ["/agent", "Private agent"],
  ["/chats", "Private chats"],
  ["/projects", "Project Memory"],
  ["/expiring", "Expiry Center"],
  ["/marketplace", "Marketplace"],
  ["/trade", "Trade room"],
  ["/season-1", "Season 1"],
  ["/agents", "Agents · ERC-8004"],
  ["/tools", "Tools · ERC-8257"],
  ["/?filter=free#catalog", "Free tools"],
  ["/pricing", "Pricing"],
  ["/developers", "Developers"],
  ["/platform", "Platform"],
  ["/status", "Status"],
  ["/support", "Support"],
] as const;

export function navbarHtml(activePath: string, logoUrl = DEFAULT_LOGO_URL): string {
  const links = NAVBAR_LINKS.map(([href, label]) =>
    `<a href="${href}"${href === activePath ? ' aria-current="page"' : ""}>${label}${(href as string) === "/expiring" ? '<span id="expiryBadge" class="expiry-badge" hidden></span>' : ""}</a>`,
  ).join("");
  const sideLinks = SIDEBAR_LINKS.map(([href, label]) =>
    `<a href="${href}"${href === "/trade" || href === "/season-1" || href === "/platform" ? ' data-net-only="sepolia"' : ""}${href === activePath ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  const src = safeLogoUrl(logoUrl).replaceAll("&", "&amp;");
  return `<div class="ownerz-navwrap"><script>try{if(localStorage.getItem('ownerz_sidebar_collapsed')==='1')document.documentElement.classList.add('sidebar-collapsed');document.documentElement.setAttribute('data-network-view',localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia')}catch(e){}</script>`
    + `<header class="brand"><button type="button" class="ownerz-burger" id="ownerzBurger" aria-label="Toggle sidebar" aria-expanded="true"><svg class="ownerz-burger-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><a class="brand-logo" href="/" aria-label="Ownerz home"><img class="brand-wordmark" src="${src}" width="900" height="324" alt="Ownerz"><img class="brand-mark" src="/assets/ownerz-butterfly-favicon-192.png" width="192" height="192" alt="" aria-hidden="true"></a><form class="nav-search" action="/" method="get" role="search"><input name="q" type="search" placeholder="Search tools…" aria-label="Search tools" autocomplete="off"></form><nav class="nav" aria-label="Ownerz">${links}<a class="repo-link" href="${OWNERZ_REPO_URL}" target="_blank" rel="noopener noreferrer" title="Read the Ownerz source on GitHub (source-available, not MIT)">GitHub ↗</a></nav><div class="earn-cluster" id="earnCluster"><div class="gift-wrap"><button type="button" class="gift-btn" id="giftBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Earn credits: claim trial or open Season 1" title="Earn credits"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16v10H4zM12 10v10M3 6h18v4H3zM12 6c-4 0-5-4-2.5-4C12 2 12 6 12 6zm0 0c4 0 5-4 2.5-4C12 2 12 6 12 6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span class="gift-dot" id="giftDot" aria-hidden="true"></span></button><div class="gift-menu" id="giftMenu" role="menu" hidden><p>Earn credits</p><a role="menuitem" id="giftClaimItem" data-trial-cta href="/#walletPanel"><b id="giftClaimTitle">Claim free trial</b><small id="giftClaimSub">25 credits · Sepolia testnet · once per wallet</small></a><a role="menuitem" data-net-only="sepolia" href="/season-1"><b>Season 1</b><small>Missions and points for real use</small></a></div></div></div>${WALLET_HTML}</header></div>`
    + `<div class="ownerz-backdrop" id="ownerzBackdrop" hidden></div><aside class="ownerz-sidebar" id="ownerzSidebar" aria-label="Ownerz workspace"><button type="button" class="side-close" id="ownerzSideClose" aria-label="Close menu">×</button>`
    + `<a class="side-logo" href="/" aria-label="Ownerz home"><img src="${src}" width="900" height="324" alt="Ownerz"></a>`
    + `<div class="side-sec"><p class="side-kick">// Workspace</p><nav aria-label="Workspace">${sideLinks}</nav></div>`
    + `<div class="side-sec"><p class="side-kick">// Wallet</p><div class="side-row"><span>Network view</span><strong id="sideNet">TESTNET</strong></div><div class="side-row"><span>Credits</span><strong id="sideCredits">125 cr</strong></div><p class="side-note">The pill changes network view only; your signed session changes only when you connect and sign on that network.</p></div>`
    + `<div class="side-sec" data-net-only="sepolia"><p class="side-kick">// Season 1</p><p class="side-note">Points for real use, missions with caps. No token promise.</p><nav aria-label="Season 1"><a href="/season-1">Open Season 1</a></nav></div>`
    + `<div class="side-sec" data-net-only="mainnet"><p class="side-kick">// Rails</p><div class="side-row"><span>Mainnet</span><strong>OPEN</strong></div><div class="side-row"><span>Caps</span><strong>USD 10/20/200</strong></div><p class="side-note">Quote before charge. Signed receipt after. Payment links pay the creator, never credits.</p></div>`
    + `</aside><script>(function(){var c=document.getElementById('earnCluster'),g=document.getElementById('giftBtn'),m=document.getElementById('giftMenu'),dot=document.getElementById('giftDot'),claim=document.getElementById('giftClaimItem');if(!c||!g||!m)return;function close(){m.hidden=true;g.setAttribute('aria-expanded','false')}function netView(){try{return localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia'}catch(e){return 'sepolia'}}function renderTrial(){var main=netView()==='mainnet';var t=document.getElementById('giftClaimTitle'),sub=document.getElementById('giftClaimSub');if(t)t.textContent='Claim free trial';if(sub)sub.textContent=main?'25 credits · mainnet · 30 days · once per wallet':'25 credits · Sepolia testnet · once per wallet'}g.addEventListener('click',function(e){e.stopPropagation();renderTrial();var open=m.hidden;m.hidden=!open;g.setAttribute('aria-expanded',String(open))});document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('[data-trial-cta]');if(a){e.preventDefault();close();renderTrial();if(location.pathname==='/'){var panel=document.getElementById('walletPanel');if(panel){panel.scrollIntoView({behavior:'smooth',block:'center'});history.replaceState(null,'','/#walletPanel')}else location.href='/#walletPanel'}else location.href='/#walletPanel';return}if(!c.contains(e.target))close()});document.addEventListener('keydown',function(e){if(e.key==='Escape')close()});async function state(){try{var d=await (await fetch('/api/session',{credentials:'same-origin',cache:'no-store'})).json();var net=netView()==='mainnet'?'starknet-mainnet':'starknet-sepolia';var claimed=Boolean(d.authenticated&&(d.trial_claimed_by_network?d.trial_claimed_by_network[net]:d.trial_claimed));if(dot)dot.hidden=claimed;if(claim)claim.hidden=claimed}catch(e){if(dot)dot.hidden=false;if(claim)claim.hidden=false}}window.addEventListener('ownerz:balance',state);window.addEventListener('ownerz:network',function(){renderTrial();state()});window.addEventListener('focus',state);document.addEventListener('DOMContentLoaded',renderTrial);renderTrial();state();})();</script>`
    + `<nav class="ownerz-bottomnav" aria-label="Ownerz mobile"><button type="button" id="ownerzMenuBtn"><svg class="ownerz-burger-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Menu</span></button><a href="/#catalog"${activePath === "/#catalog" || activePath === "/" ? ' aria-current="page"' : ""}>▦<span>Catalog</span></a><a href="/agent"${activePath === "/agent" ? ' aria-current="page"' : ""}>◐<span>Agent</span></a><a href="/chats"${activePath === "/chats" ? ' aria-current="page"' : ""}>✉<span>Chats</span></a><a href="/pricing"${activePath === "/pricing" ? ' aria-current="page"' : ""}>◈<span>Pricing</span></a></nav>`
    + `<script>(function(){var sb=document.getElementById('ownerzSidebar'),bd=document.getElementById('ownerzBackdrop'),x=document.getElementById('ownerzSideClose');var b=document.getElementById('ownerzBurger'),m=document.getElementById('ownerzMenuBtn'),opener=null;
function drawer(){return window.innerWidth<1024}
function sync(){var open=sb.classList.contains('open');if(bd)bd.hidden=!(drawer()&&open);if(b)b.setAttribute('aria-expanded',String(drawer()?open:!document.documentElement.classList.contains('sidebar-collapsed')))}
function closeDrawer(){if(!sb.classList.contains('open'))return;sb.classList.remove('open');sync();if(opener)opener.focus()}
function tog(e){opener=e&&e.currentTarget||b;if(!drawer()){var collapsed=document.documentElement.classList.toggle('sidebar-collapsed');try{localStorage.setItem('ownerz_sidebar_collapsed',collapsed?'1':'0')}catch(err){}}else{sb.classList.toggle('open');if(sb.classList.contains('open')&&x)x.focus()}sync()}
if(b)b.addEventListener('click',tog);if(m)m.addEventListener('click',tog);
if(x)x.addEventListener('click',closeDrawer);if(bd)bd.addEventListener('click',closeDrawer);
document.addEventListener('keydown',function(e){if(e.key==='Escape')closeDrawer()});
window.addEventListener('resize',function(){if(!drawer())sb.classList.remove('open');sync()});sync();})();</script>`
    + `<script>(function(){var badge=document.getElementById('expiryBadge');if(!badge)return;async function load(){try{var r=await fetch('/api/expiring/count',{credentials:'same-origin',cache:'no-store'});if(!r.ok){badge.hidden=true;return}var d=await r.json();var n=Number(d.expiring_soon_count||0);badge.hidden=!n;badge.textContent=n>99?'99+':String(n);badge.title=n+' item(s) expired, in grace, or expiring within 7 days'}catch(e){badge.hidden=true}}window.addEventListener('ownerz:network',load);window.addEventListener('ownerz:balance',load);load();})();</script>` + NETWORK_VIEW_SCRIPT + DROPDOWN_SCRIPT;
}

export const COPY_SCRIPT = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard&&navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1600)}).catch(function(){})});</script>`;

// Shared prominent source footer: the code is readable on purpose.
// Source-available under the Ownerz Source-Available License 1.0,
// explicitly not MIT / not OSI open source.
export function footerHtml(): string {
  return `<footer class="ownerz-footer"><div><b>Read the code.</b><p>Ownerz is source-available on GitHub for transparency and security audit — Ownerz Source-Available License 1.0, not MIT. Commercial use, hosting, copying or rebranding needs an explicit licence.</p></div><a class="repo-cta" href="${OWNERZ_REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub repo ↗</a></footer>`;
}
