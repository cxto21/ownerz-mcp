import type { Hono } from "hono";
import { COPY_SCRIPT, NAVBAR_CSS, footerHtml, navbarHtml } from "../navbar";
import { authenticateSession } from "../session";
import { siteHeadHtml } from "../site-meta";
import type { Env } from "../types";
import { PLATFORM_SCOPES, platformEnabled, type PlatformEnv } from "./shared";

/**
 * Ownerz Platform console (/platform).
 *
 * Positioning and the developer console in one surface: signed-out
 * visitors get the explanation and a wallet connect path; a Sepolia
 * wallet session gets the working console over the real
 * /api/platform/* developer endpoints; a mainnet session gets an
 * explicit blocked state (Platform is Starknet Sepolia testnet/demo
 * only in this phase and never debits a mainnet balance); and a
 * deployment without PLATFORM_ENABLED gets the gated state.
 *
 * The page is a thin client over the existing endpoints. It never
 * asks for, stores, or re-renders a secret key: secrets returned by
 * create/rotate calls are shown exactly once in a popup, copied by
 * the developer into a secret store, and cleared from the DOM when
 * the popup closes. Lists only ever show prefixes.
 *
 * Mounting (minimal, in the app entry):
 *   import { mountPlatformConsole } from "./platform/console";
 *   mountPlatformConsole(app);
 */

export type PlatformConsoleSessionState = "signed-out" | "sepolia" | "mainnet" | "unknown";

export interface PlatformConsoleOptions {
  origin?: string;
  /** PLATFORM_ENABLED gate as resolved by the server for first paint. */
  platformEnabled?: boolean;
  /** Session network as resolved by the server for first paint. */
  sessionState?: PlatformConsoleSessionState;
}

/** Conservative starter values for the BASTION by Treazury preset. */
export const BASTION_PLATFORM_PRESET = {
  name: "BASTION by Treazury",
  slug: "bastion",
  billing_mode: "developer",
  developer_share_percent: 100,
  allowed_origins: ["https://bastion-treazury.pages.dev"],
  // No verified BASTION callback/webhook endpoint is documented yet;
  // the preset leaves both fields empty with a placeholder to confirm
  // instead of inventing an endpoint.
  redirect_uris: [] as string[],
  webhook_url: "",
  max_charge_credits: 100,
  daily_cap_credits: 500,
  storage_quota_bytes: 1048576,
  secret_key_spending_cap_credits: 500,
} as const;

const CONNECT_SCOPES = [
  "platform:read",
  "storage:read",
  "storage:write",
  "channels:create",
  "payments:create",
  "unlocks:create",
  "entitlements:read",
  "billing:charge",
] as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function scopeCheckboxes(name: string, scopes: readonly string[], checked: readonly string[]): string {
  return scopes.map((scope) =>
    `<label class="pf-check"><input type="checkbox" name="${name}" value="${escapeHtml(scope)}"${checked.includes(scope) ? " checked" : ""}> <code>${escapeHtml(scope)}</code></label>`,
  ).join("");
}

const CONSOLE_CSS = `
:root{color-scheme:dark;--ink:#eef3ff;--muted:#a9b6d9;--line:rgba(112,145,255,.34);--accent:#99b0ff;--warn:#ffd38a;--bad:#ff9aaa;--good:#7df0c2}
*{box-sizing:border-box}html,body{overflow-x:clip}
body{margin:0;min-height:100vh;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#02040a;line-height:1.6}
body::before{content:"";position:fixed;inset:0;z-index:-2;background:radial-gradient(circle at 78% 4%,rgba(65,92,255,.30),transparent 34rem),radial-gradient(circle at 6% 40%,rgba(116,75,255,.14),transparent 28rem),#02040a}
a{color:var(--accent)}
.plat{width:min(1120px,calc(100% - 36px));margin:0 auto;padding:44px 0 30px}
.plat .eyebrow{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);font-weight:700;margin:0 0 14px}
.plat h1{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:clamp(30px,5.4vw,54px);line-height:1.06;margin:0 0 16px;max-width:920px}
.plat h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:clamp(18px,2.6vw,24px);margin:0 0 10px}
.plat h3{font-size:16px;margin:0 0 8px}
.plat .lede{font-size:clamp(16px,2.2vw,20px);color:#d2ddf7;max-width:860px;margin:0 0 14px}
.plat .muted,.plat p{color:var(--muted)}
.plat .truth{border:1px solid rgba(251,191,36,.55);background:rgba(251,191,36,.09);border-radius:2px;padding:13px 16px;color:#ffe1a8;font-size:14px;margin:22px 0}
.plat .truth b{color:#fff}
.plat .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px;margin:18px 0}
.plat .card,.plat .panel{background:linear-gradient(145deg,rgba(13,20,52,.62),rgba(5,8,18,.66));border:1px solid var(--line);border-radius:2px;padding:20px;box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,243,255,.10);backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4)}
.plat .panel{margin:18px 0}
.plat .badge{display:inline-flex;border:1px solid var(--line);border-radius:2px;padding:4px 10px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);font-weight:700}
.plat .btn{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;font-weight:800;display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:11px 18px;border:1px solid rgba(153,176,255,.65);border-radius:2px;background:rgba(112,145,255,.14);color:#fff;text-decoration:none;cursor:pointer}
.plat .btn:hover{background:rgba(112,145,255,.26)}
.plat .btn.primary{background:rgba(238,243,255,.95);color:#050812;border-color:rgba(238,243,255,.95)}
.plat .btn.danger{border-color:rgba(255,154,170,.6);background:rgba(255,90,120,.10)}
.plat .btn:disabled{opacity:.45;cursor:not-allowed}
.plat .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.plat .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin:14px 0}
.plat label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#d2ddf7;font-weight:600}
.plat label small{color:var(--muted);font-weight:400;line-height:1.45}
.plat input[type=text],.plat input[type=url],.plat input[type=number],.plat textarea,.plat select{width:100%;min-height:48px;background:rgba(4,7,26,.78);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:11px 13px;font:inherit;font-size:15px}
.plat textarea{min-height:74px;resize:vertical}
.plat .pf-check{flex-direction:row;align-items:center;gap:8px;font-weight:500;padding:7px 0}
.plat .pf-check input{width:18px;height:18px;accent-color:#99b0ff;flex:none}
.plat code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:.92em;color:#eef3ff;overflow-wrap:anywhere}
.plat pre{overflow:auto;background:rgba(3,5,18,.82);border:1px solid var(--line);border-radius:2px;padding:15px;color:#e8eeff;line-height:1.55;font-size:13px}
.plat table{width:100%;border-collapse:collapse}
.plat th,.plat td{text-align:left;vertical-align:top;padding:11px 10px;border-bottom:1px solid rgba(112,145,255,.20);font-size:14px}
.plat th{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
.plat td{color:#d2ddf7}
.plat .table-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:2px}
.plat .status{min-height:24px;font-size:14px;color:var(--accent)}
.plat .status.error{color:var(--bad)}
.plat .meter{height:12px;border:1px solid var(--line);border-radius:2px;background:rgba(4,7,26,.8);overflow:hidden;margin:8px 0}
.plat .meter>i{display:block;height:100%;background:linear-gradient(90deg,#728fff,#99b0ff);width:0}
.plat .state{border-left:3px solid var(--accent);padding:6px 0 6px 18px;margin:22px 0}
.plat .state.warn{border-color:var(--warn)}
.plat .state.bad{border-color:var(--bad)}
.plat .state.good{border-color:var(--good)}
.pf-secret-backdrop{position:fixed;inset:0;z-index:120;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(2,4,10,.72);backdrop-filter:blur(8px)}
.pf-secret-backdrop.open{display:flex}
.pf-secret{width:min(620px,100%);max-height:calc(100dvh - 40px);overflow:auto;background:linear-gradient(160deg,rgba(12,18,38,.98),rgba(2,4,10,.99));border:1px solid rgba(153,176,255,.6);border-radius:2px;padding:24px;color:var(--ink);box-shadow:0 28px 76px rgba(0,0,0,.68)}
.pf-secret input{width:100%;min-height:48px;background:rgba(4,7,26,.9);color:#fff;border:1px solid var(--line);border-radius:2px;padding:11px 13px;font-family:"IBM Plex Mono",monospace;font-size:13px;margin:6px 0 10px}
@media(max-width:760px){.plat{width:calc(100% - 28px);padding-top:30px}.plat .card,.plat .panel{padding:16px}.plat .btn{flex:1 1 auto}}
`;

const CONSOLE_JS = `
(function(){
"use strict";
var root=document.getElementById("platformConsole");
if(!root)return;
function $(id){return document.getElementById(id)}
function esc(t){return String(t==null?"":t).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function lines(id){return $(id).value.split(/\\n+/).map(function(s){return s.trim()}).filter(Boolean)}
function num(id){var n=Number($(id).value);return Number.isFinite(n)?Math.floor(n):0}
var state={enabled:root.getAttribute("data-platform-enabled")==="true",session:root.getAttribute("data-session-state")||"unknown",products:[],selectedId:"",keys:[],operations:[],deliveries:[],opsPage:0,delPage:0,editingId:"",verifier:""};
var PAGE=10;
function say(id,msg,isError){var el=$(id);if(!el)return;el.textContent=msg||"";el.classList.toggle("error",Boolean(isError))}
async function api(path,options){
  var opts=options||{};
  var r=await fetch(path,{method:opts.method||"GET",credentials:"same-origin",cache:"no-store",
    headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
    body:opts.body===undefined?undefined:JSON.stringify(opts.body)});
  var d=await r.json().catch(function(){return{}});
  if(!r.ok)throw new Error((d.detail||d.title||("Request failed ("+r.status+")"))+(d.code?" ["+d.code+"]":""));
  return d;
}
function showState(){
  var gated=!state.enabled;
  $("pfStateGated").hidden=!gated;
  $("pfStateSignedOut").hidden=gated||state.session!=="signed-out";
  $("pfStateMainnet").hidden=gated||state.session!=="mainnet";
  $("pfStateSepolia").hidden=gated||state.session!=="sepolia";
  $("pfStateChecking").hidden=gated||state.session!=="unknown";
  $("pfConsole").hidden=gated||state.session!=="sepolia";
}
async function refreshState(){
  try{
    var health=await api("/api/platform/health");
    state.enabled=Boolean(health.enabled);
  }catch(e){/* keep server-rendered gate */}
  try{
    var s=await api("/api/session");
    if(!s.authenticated)state.session="signed-out";
    else if(s.network==="starknet-mainnet")state.session="mainnet";
    else state.session="sepolia";
  }catch(e){if(state.session==="unknown")state.session="signed-out"}
  showState();
  if(state.enabled&&state.session==="sepolia")await loadProducts();
}
function connectWallet(){
  var b=document.getElementById("navConnect");
  if(b&&!b.hidden){b.click();return}
  location.href="/?connect=1#walletPanel";
}
$("pfConnectBtn").addEventListener("click",connectWallet);
$("pfSwitchSepoliaBtn").addEventListener("click",function(){
  // View and session are different things: flipping the view alone
  // never changes the signed session. Set the view to Sepolia, then
  // send the developer through a fresh Sepolia wallet signature.
  try{if(window.__ownerzSetNetworkView)window.__ownerzSetNetworkView("sepolia");else localStorage.setItem("ownerz_network_view","sepolia")}catch(e){}
  location.href="/?connect=1#walletPanel";
});
// --- Show-once secret popup: values live only in this popup's DOM
// and are cleared on close; they are never re-rendered into lists,
// storage, or snippets.
function showSecrets(title,items){
  var box=$("pfSecretItems");
  box.innerHTML=items.map(function(item,i){
    return '<label>'+esc(item.label)+'<input id="pfSecretValue'+i+'" type="text" readonly autocomplete="off" spellcheck="false"></label>'+
      '<div class="row"><button type="button" class="btn" data-copy-secret="'+i+'">Copy</button></div>';
  }).join("");
  items.forEach(function(item,i){$("pfSecretValue"+i).value=item.value});
  $("pfSecretTitle").textContent=title;
  $("pfSecretBackdrop").classList.add("open");
  var first=$("pfSecretValue0");if(first){first.focus();first.select()}
  box.querySelectorAll("[data-copy-secret]").forEach(function(btn){
    btn.addEventListener("click",async function(){
      var input=$("pfSecretValue"+btn.getAttribute("data-copy-secret"));
      try{await navigator.clipboard.writeText(input.value);btn.textContent="Copied"}
      catch(e){input.select();btn.textContent="Select and copy"}
      setTimeout(function(){btn.textContent="Copy"},1800);
    });
  });
}
function closeSecrets(){
  var box=$("pfSecretItems");
  box.querySelectorAll("input").forEach(function(input){input.value=""});
  box.innerHTML="";
  $("pfSecretBackdrop").classList.remove("open");
}
$("pfSecretClose").addEventListener("click",closeSecrets);
$("pfSecretBackdrop").addEventListener("click",function(e){if(e.target===this)closeSecrets()});
document.addEventListener("keydown",function(e){if(e.key==="Escape")closeSecrets()});
function secretsFrom(d){
  var items=[];
  if(d.secret_key)items.push({label:"Secret key (server only, shown once)",value:String(d.secret_key)});
  if(d.webhook_secret)items.push({label:"Webhook secret (shown once)",value:String(d.webhook_secret)});
  if(d.publishable_key&&d.secret_key)items.push({label:"Publishable key (public identifier)",value:String(d.publishable_key)});
  return items;
}
// --- Products -------------------------------------------------------
function selectedProduct(){return state.products.filter(function(p){return p.product_id===state.selectedId})[0]||null}
async function loadProducts(){
  try{
    var d=await api("/api/platform/products");
    state.products=d.products||[];
    var sel=$("pfProductSelect");
    sel.innerHTML=state.products.length
      ? state.products.map(function(p){return '<option value="'+esc(p.product_id)+'">'+esc(p.name)+" ("+esc(p.slug)+")</option>"}).join("")
      : '<option value="">No products yet - create one below</option>';
    if(!selectedProduct())state.selectedId=state.products.length?state.products[0].product_id:"";
    sel.value=state.selectedId;
    renderProducts();
    await loadSelected();
  }catch(e){say("pfProductsStatus",e.message,true)}
}
function renderProducts(){
  var box=$("pfProductList");
  if(!state.products.length){box.innerHTML='<p class="muted">No products yet. Create your first product below, or start from the BASTION preset.</p>';return}
  box.innerHTML='<div class="table-wrap"><table><thead><tr><th>Product</th><th>Billing</th><th>Caps</th><th>Origins</th></tr></thead><tbody>'+
    state.products.map(function(p){
      return "<tr><td><strong>"+esc(p.name)+"</strong><br><code>"+esc(p.slug)+"</code> · "+esc(p.status)+"<br><small>"+esc(p.network)+" · testnet only</small></td>"+
      "<td>"+esc(p.billing_mode)+(p.billing_mode==="hybrid"?" ("+Math.round(p.developer_share_bps/100)+"% developer)":"")+"</td>"+
      "<td>max "+esc(p.max_charge_credits)+" / charge<br>daily "+esc(p.daily_cap_credits)+" credits<br>storage quota "+esc(p.storage_quota_bytes)+" bytes</td>"+
      "<td>"+(p.allowed_origins||[]).map(function(o){return "<code>"+esc(o)+"</code>"}).join("<br>")+"</td></tr>";
    }).join("")+"</tbody></table></div>";
}
$("pfProductSelect").addEventListener("change",function(){state.selectedId=this.value;state.opsPage=0;state.delPage=0;loadSelected()});
$("pfReloadProducts").addEventListener("click",loadProducts);
$("pfBastionPreset").addEventListener("click",function(){
  state.editingId="";
  $("pfName").value="BASTION by Treazury";
  $("pfSlug").value="bastion";$("pfSlug").disabled=false;
  $("pfBillingMode").value="developer";
  $("pfShare").value="100";
  $("pfOrigins").value="https://bastion-treazury.pages.dev";
  $("pfRedirects").value="";
  $("pfWebhookUrl").value="";
  $("pfMaxCharge").value="100";
  $("pfDailyCap").value="500";
  $("pfStorageQuotaMb").value="1";
  $("pfSecretCap").value="500";
  $("pfProductSubmit").textContent="Create product";
  say("pfProductFormStatus","BASTION preset loaded: developer-pays, conservative caps (100/charge, 500/day, 1 MB storage). Add the exact redirect URI and webhook endpoint once BASTION confirms them; the preset does not invent either.");
  $("pfName").scrollIntoView({behavior:"smooth",block:"center"});
});
$("pfLoadForEdit").addEventListener("click",function(){
  var p=selectedProduct();if(!p){say("pfProductFormStatus","Select a product first.",true);return}
  state.editingId=p.product_id;
  $("pfName").value=p.name;$("pfSlug").value=p.slug;$("pfSlug").disabled=true;
  $("pfBillingMode").value=p.billing_mode;
  $("pfShare").value=String(Math.round(p.developer_share_bps/100));
  $("pfOrigins").value=(p.allowed_origins||[]).join("\\n");
  $("pfRedirects").value=(p.redirect_uris||[]).join("\\n");
  $("pfWebhookUrl").value=p.webhook_url||"";
  $("pfMaxCharge").value=String(p.max_charge_credits);
  $("pfDailyCap").value=String(p.daily_cap_credits);
  $("pfStorageQuotaMb").value=String(Math.max(1,Math.round(p.storage_quota_bytes/1048576)));
  $("pfProductSubmit").textContent="Save product changes";
  say("pfProductFormStatus","Editing "+p.name+". Slug is immutable; secret-key cap applies only at creation.");
});
$("pfProductSubmit").addEventListener("click",async function(){
  var mode=$("pfBillingMode").value;
  var body={
    name:$("pfName").value.trim(),
    billing_mode:mode,
    allowed_origins:lines("pfOrigins"),
    redirect_uris:lines("pfRedirects"),
    webhook_url:$("pfWebhookUrl").value.trim()||null,
    max_charge_credits:num("pfMaxCharge"),
    daily_cap_credits:num("pfDailyCap"),
    storage_quota_bytes:Math.max(1024,num("pfStorageQuotaMb")*1048576)
  };
  if(mode==="hybrid")body.developer_share_bps=Math.min(9999,Math.max(1,num("pfShare")*100));
  try{
    this.disabled=true;
    var d;
    if(state.editingId){
      d=await api("/api/platform/products/"+encodeURIComponent(state.editingId),{method:"PATCH",body:body});
      say("pfProductFormStatus","Product updated on Sepolia testnet. No mainnet balance was touched.");
    }else{
      body.slug=$("pfSlug").value.trim()||undefined;
      body.secret_key_spending_cap_credits=num("pfSecretCap");
      d=await api("/api/platform/products",{method:"POST",body:body});
      state.selectedId=d.product_id||state.selectedId;
      say("pfProductFormStatus","Product created on Sepolia testnet. Copy the secret now: it is shown once and stored only as a hash.");
    }
    var items=secretsFrom(d);
    if(items.length)showSecrets("Copy now - shown exactly once",items);
    state.editingId="";$("pfSlug").disabled=false;$("pfProductSubmit").textContent="Create product";
    await loadProducts();
  }catch(e){say("pfProductFormStatus",e.message,true)}
  finally{this.disabled=false}
});
// --- Keys -------------------------------------------------------------
function renderKeys(){
  var box=$("pfKeyList");
  if(!state.selectedId){box.innerHTML='<p class="muted">Select a product to see its keys. Secret keys are listed by prefix only.</p>';return}
  if(!state.keys.length){box.innerHTML='<p class="muted">No keys for this product yet.</p>';return}
  box.innerHTML='<div class="table-wrap"><table><thead><tr><th>Key</th><th>Scopes</th><th>Cap / spent</th><th>Status</th><th>Actions</th></tr></thead><tbody>'+
    state.keys.map(function(k){
      var status=k.revoked_at?"revoked":(k.expires_at&&k.expires_at*1000<Date.now()?"expired":"active");
      var label=k.kind==="publishable"&&k.publishable_key?("<code>"+esc(k.publishable_key)+"</code>"):("<code>"+esc(k.key_prefix)+"…</code>");
      return "<tr><td>"+esc(k.kind)+"<br>"+label+"</td><td>"+(k.scopes||[]).map(function(s){return "<code>"+esc(s)+"</code>"}).join(" ")+"</td>"+
      "<td>"+esc(k.spending_cap_credits)+" / "+esc(k.spent_credits)+" credits</td><td>"+status+(k.expires_at?"<br><small>expires "+esc(new Date(k.expires_at*1000).toLocaleDateString())+"</small>":"")+"</td>"+
      '<td><div class="row"><button type="button" class="btn" data-rotate-key="'+esc(k.key_id)+'"'+(status!=="active"?" disabled":"")+'>Rotate</button>'+
      '<button type="button" class="btn danger" data-revoke-key="'+esc(k.key_id)+'"'+(status!=="active"?" disabled":"")+">Revoke</button></div></td></tr>";
    }).join("")+"</tbody></table></div>";
  box.querySelectorAll("[data-rotate-key]").forEach(function(btn){
    btn.addEventListener("click",async function(){
      try{
        var d=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/keys/"+encodeURIComponent(btn.getAttribute("data-rotate-key"))+"/rotate",
          {method:"POST",body:{grace_seconds:Number($("pfRotateGrace").value)}});
        var items=secretsFrom(d);
        if(items.length)showSecrets("Rotated key - shown exactly once",items);
        say("pfKeysStatus","Key rotated. Old key: "+(d.old_key_status||"revoked")+".");
        await loadKeys();
      }catch(e){say("pfKeysStatus",e.message,true)}
    });
  });
  box.querySelectorAll("[data-revoke-key]").forEach(function(btn){
    btn.addEventListener("click",async function(){
      try{
        await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/keys/"+encodeURIComponent(btn.getAttribute("data-revoke-key"))+"/revoke",{method:"POST",body:{}});
        say("pfKeysStatus","Key revoked.");
        await loadKeys();
      }catch(e){say("pfKeysStatus",e.message,true)}
    });
  });
}
async function loadKeys(){
  if(!state.selectedId){state.keys=[];renderKeys();return}
  try{
    var d=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/keys");
    state.keys=d.keys||[];renderKeys();renderConnectDefaults();
  }catch(e){say("pfKeysStatus",e.message,true)}
}
$("pfKeyKind").addEventListener("change",function(){
  var publishable=this.value==="publishable";
  document.querySelectorAll('input[name="pfKeyScope"]').forEach(function(box){
    var allowed=box.value==="platform:read"||box.value==="connect:start";
    box.disabled=publishable&&!allowed;
    if(publishable)box.checked=allowed;
  });
  $("pfKeyCap").disabled=publishable;
});
$("pfCreateKey").addEventListener("click",async function(){
  if(!state.selectedId){say("pfKeysStatus","Create or select a product first.",true);return}
  var scopes=Array.prototype.slice.call(document.querySelectorAll('input[name="pfKeyScope"]:checked')).map(function(b){return b.value});
  var ttl=Number($("pfKeyExpiry").value);
  var body={kind:$("pfKeyKind").value,scopes:scopes,spending_cap_credits:num("pfKeyCap")};
  if(ttl>0)body.expires_in_seconds=ttl;
  try{
    this.disabled=true;
    var d=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/keys",{method:"POST",body:body});
    var items=secretsFrom(d);
    if(items.length)showSecrets("New key - shown exactly once",items);
    else if(d.publishable_key)say("pfKeysStatus","Publishable key created: "+d.publishable_key);
    await loadKeys();
  }catch(e){say("pfKeysStatus",e.message,true)}
  finally{this.disabled=false}
});
// --- Connect ----------------------------------------------------------
function renderConnectDefaults(){
  var p=selectedProduct();
  var pk=state.keys.filter(function(k){return k.kind==="publishable"&&!k.revoked_at&&k.publishable_key})[0];
  if(pk&&!$("pfConnectPk").value)$("pfConnectPk").value=pk.publishable_key;
  var sel=$("pfConnectRedirect");
  var redirects=p?(p.redirect_uris||[]):[];
  sel.innerHTML=redirects.length
    ? redirects.map(function(u){return '<option value="'+esc(u)+'">'+esc(u)+"</option>"}).join("")
    : '<option value="">Register a redirect URI on the product first</option>';
  renderConnectSnippet();
}
function b64url(bytes){
  var s="";bytes.forEach(function(b){s+=String.fromCharCode(b)});
  return btoa(s).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
}
async function buildAuthorizeUrl(){
  var pk=$("pfConnectPk").value.trim();
  var redirect=$("pfConnectRedirect").value;
  if(!pk)throw new Error("A publishable key is required. Create one above or paste the public ow_pk_test_ value.");
  if(!redirect)throw new Error("Register an exact redirect URI on the product first; Connect rejects unregistered redirects.");
  var verifierBytes=new Uint8Array(32);crypto.getRandomValues(verifierBytes);
  state.verifier=b64url(verifierBytes);
  var digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(state.verifier));
  var challenge=b64url(new Uint8Array(digest));
  var scopes=Array.prototype.slice.call(document.querySelectorAll('input[name="pfConnectScope"]:checked')).map(function(b){return b.value});
  if(!scopes.length)throw new Error("Choose at least one Connect scope.");
  var stateBytes=new Uint8Array(16);crypto.getRandomValues(stateBytes);
  var params=new URLSearchParams({
    publishable_key:pk,redirect_uri:redirect,response_type:"code",
    code_challenge:challenge,code_challenge_method:"S256",
    scope:scopes.join(" "),spending_cap_credits:$("pfConnectCap").value,
    state:b64url(stateBytes)
  });
  return location.origin+"/connect/authorize?"+params.toString();
}
function renderConnectSnippet(){
  var redirect=$("pfConnectRedirect").value||"https://your-product.example/connect/callback";
  $("pfConnectSnippet").textContent=
    "// Server-side exchange. Keys come from environment variables only -\\n"+
    "// never paste a secret value into code, config, chat, or this console.\\n"+
    "const res = await fetch(process.env.OWNERZ_BASE_URL + \\"/api/platform/connect/token\\", {\\n"+
    "  method: \\"POST\\",\\n"+
    "  headers: { \\"content-type\\": \\"application/json\\" },\\n"+
    "  body: JSON.stringify({\\n"+
    "    code, // from the redirect query string\\n"+
    "    code_verifier: process.env.OWNERZ_CONNECT_CODE_VERIFIER,\\n"+
    "    redirect_uri: \\""+redirect+"\\",\\n"+
    "    publishable_key: process.env.OWNERZ_PUBLISHABLE_KEY,\\n"+
    "    // or authenticate the exchange with a secret key header:\\n"+
    "    // authorization: \\"Bearer \\" + process.env.OWNERZ_SECRET_KEY\\n"+
    "  }),\\n"+
    "});\\n"+
    "// Session: 1 hour, scoped, spend-capped, opaque per-product subject.";
}
$("pfConnectRedirect").addEventListener("change",renderConnectSnippet);
$("pfBuildConnect").addEventListener("click",async function(){
  try{
    var url=await buildAuthorizeUrl();
    $("pfAuthorizeUrl").value=url;
    $("pfCodeVerifier").value=state.verifier;
    renderConnectSnippet();
    say("pfConnectStatus","Authorize URL built with PKCE S256 (classical interop, named honestly). Store the code verifier in your app session; it is shown here only for this test flow.");
  }catch(e){say("pfConnectStatus",e.message,true)}
});
$("pfOpenConnect").addEventListener("click",async function(){
  try{
    if(!$("pfAuthorizeUrl").value)$("pfAuthorizeUrl").value=await buildAuthorizeUrl(),$("pfCodeVerifier").value=state.verifier;
    window.open($("pfAuthorizeUrl").value,"_blank","noopener");
  }catch(e){say("pfConnectStatus",e.message,true)}
});
// --- Billing, webhooks, summaries --------------------------------------
function paginate(items,page){
  var pages=Math.max(1,Math.ceil(items.length/PAGE));
  var current=Math.min(page,pages-1);
  return {rows:items.slice(current*PAGE,current*PAGE+PAGE),page:current,pages:pages};
}
function renderBilling(){
  var p=selectedProduct();
  var settled=state.operations.filter(function(o){return o.status==="settled"||o.status==="succeeded"||o.status==="completed"});
  var total=settled.reduce(function(sum,o){return sum+Number(o.credits||0)},0);
  var dev=settled.reduce(function(sum,o){return sum+Number(o.developer_credits||0)},0);
  var user=settled.reduce(function(sum,o){return sum+Number(o.user_credits||0)},0);
  var today=new Date();today.setUTCHours(0,0,0,0);
  var todayCredits=settled.filter(function(o){return Number(o.created_at||0)*1000>=today.getTime()})
    .reduce(function(sum,o){return sum+Number(o.credits||0)},0);
  var dailyCap=p?Number(p.daily_cap_credits||0):0;
  var pct=dailyCap?Math.min(100,Math.round(todayCredits/dailyCap*100)):0;
  $("pfBillingMeter").innerHTML=
    "<p><strong>"+total+" credits</strong> settled in the latest "+state.operations.length+" operations (bounded list, newest first) · developer "+dev+" · user "+user+".</p>"+
    "<p>Today (UTC): "+todayCredits+" of "+dailyCap+" daily-cap credits ("+pct+"%). Per-charge cap: "+(p?p.max_charge_credits:"-")+" credits. Billing mode: "+(p?esc(p.billing_mode):"-")+
    ". Every charge is quoted and capped before debit; Sepolia testnet credits only, no mainnet debit.</p>"+
    '<div class="meter" role="img" aria-label="Daily cap usage '+pct+' percent"><i style="width:'+pct+'%"></i></div>';
  var page=paginate(state.operations,state.opsPage);state.opsPage=page.page;
  $("pfOpsList").innerHTML=state.operations.length
    ? '<div class="table-wrap"><table><thead><tr><th>Operation</th><th>Kind</th><th>Credits</th><th>Split</th><th>Status</th><th>When</th></tr></thead><tbody>'+
      page.rows.map(function(o){
        return "<tr><td><code>"+esc(o.id)+"</code>"+(o.reference_id?"<br><small>"+esc(o.reference_id)+"</small>":"")+"</td><td>"+esc(o.kind)+"</td><td>"+esc(o.credits)+"</td>"+
        "<td>dev "+esc(o.developer_credits)+" · user "+esc(o.user_credits)+"</td><td>"+esc(o.status)+(o.error_code?"<br><small>"+esc(o.error_code)+"</small>":"")+"</td>"+
        "<td>"+esc(o.created_at?new Date(o.created_at*1000).toLocaleString():"")+"</td></tr>";
      }).join("")+"</tbody></table></div>"
    : '<p class="muted">No billing operations yet for this product.</p>';
  $("pfOpsPageInfo").textContent="Page "+(page.page+1)+" / "+page.pages+" · "+state.operations.length+" operations";
  $("pfOpsPrev").disabled=page.page<=0;$("pfOpsNext").disabled=page.page>=page.pages-1;
  renderSummaries();
}
$("pfOpsPrev").addEventListener("click",function(){state.opsPage--;renderBilling()});
$("pfOpsNext").addEventListener("click",function(){state.opsPage++;renderBilling()});
function renderDeliveries(){
  var page=paginate(state.deliveries,state.delPage);state.delPage=page.page;
  $("pfDeliveryList").innerHTML=state.deliveries.length
    ? '<div class="table-wrap"><table><thead><tr><th>Delivery</th><th>Event</th><th>Status</th><th>Attempts</th><th>When</th></tr></thead><tbody>'+
      page.rows.map(function(d){
        return "<tr><td><code>"+esc(d.id||d.delivery_id||"")+"</code></td><td>"+esc(d.event_type||d.type||"")+"</td><td>"+esc(d.status||"")+"</td><td>"+esc(d.attempts==null?"":d.attempts)+"</td><td>"+esc(d.created_at?new Date(d.created_at*1000).toLocaleString():"")+"</td></tr>";
      }).join("")+"</tbody></table></div>"
    : '<p class="muted">No webhook deliveries yet. Set a webhook URL on the product to receive signed events.</p>';
  $("pfDelPageInfo").textContent="Page "+(page.page+1)+" / "+page.pages+" · "+state.deliveries.length+" deliveries";
  $("pfDelPrev").disabled=page.page<=0;$("pfDelNext").disabled=page.page>=page.pages-1;
}
$("pfDelPrev").addEventListener("click",function(){state.delPage--;renderDeliveries()});
$("pfDelNext").addEventListener("click",function(){state.delPage++;renderDeliveries()});
$("pfRotateWebhook").addEventListener("click",async function(){
  if(!state.selectedId){say("pfWebhookStatus","Select a product first.",true);return}
  try{
    var d=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/webhook-secret/rotate",{method:"POST",body:{}});
    var items=secretsFrom(d);
    if(items.length)showSecrets("New webhook secret - shown exactly once",items);
    say("pfWebhookStatus","Webhook secret rotated to version "+(d.webhook_secret_version||"")+". The previous secret stops verifying immediately.");
  }catch(e){say("pfWebhookStatus",e.message,true)}
});
function countKinds(match){
  return state.operations.filter(function(o){return match.test(String(o.kind||""))}).length;
}
function renderSummaries(){
  var p=selectedProduct();
  var cards=[
    ["Storage","Hosted · not end-to-end encrypted","Worker sees plaintext on write/read; envelope-encrypted at rest (AES-256-GCM, PQC-ready wrap). Priced size x time, retention 7/30/90/365 days.",
      (p?("Quota "+p.storage_quota_bytes+" bytes. "):"")+countKinds(/storage/)+" storage operation(s) in the latest billing list. Objects are read with a product credential server-side; this console never asks for your secret key."],
    ["Entitlements","Metadata only · opaque subject","Grants are checked by entitlement key for an opaque per-product subject; no wallet, username, or email crosses to the product.",
      countKinds(/entitlement/)+" entitlement operation(s) in the latest billing list. Grant/revoke run server-side with a secret key (entitlements:write)."],
    ["Private channels","Ciphertext-only · end-to-end encrypted","ML-KEM-768 envelope + AES-256-GCM in the browser; the server stores ciphertext and the key lives in the link fragment.",
      countKinds(/channel/)+" channel operation(s) in the latest billing list. Channel content is never readable from this console."],
    ["Payment requests","Public on-chain · payout to creator","Amount and timing are public on-chain; payout goes to the creator wallet via escrow and never issues Ownerz credits.",
      countKinds(/payment/)+" payment operation(s) in the latest billing list. Creation carries no platform fee."],
    ["Paid file unlocks","Wrapped key escrowed by Ownerz","The file key is wrapped and escrowed until payment releases it; declared honestly as not end-to-end encrypted against Ownerz.",
      countKinds(/unlock/)+" unlock operation(s) in the latest billing list. Storage is quoted size x time before charge."]
  ];
  $("pfSummaryGrid").innerHTML=cards.map(function(c){
    return '<article class="card"><span class="badge">'+esc(c[1])+'</span><h3 style="margin-top:12px">'+esc(c[0])+"</h3><p>"+esc(c[2])+"</p><p>"+esc(c[3])+"</p></article>";
  }).join("");
}
async function loadSelected(){
  renderConnectDefaults();renderSummaries();
  if(!state.selectedId){state.keys=[];state.operations=[];state.deliveries=[];renderKeys();renderBilling();renderDeliveries();return}
  await loadKeys();
  try{
    var ops=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/billing/operations");
    state.operations=ops.operations||[];
  }catch(e){state.operations=[];say("pfBillingStatus",e.message,true)}
  renderBilling();
  try{
    var del=await api("/api/platform/products/"+encodeURIComponent(state.selectedId)+"/webhook-deliveries");
    state.deliveries=del.deliveries||[];
  }catch(e){state.deliveries=[];say("pfWebhookStatus",e.message,true)}
  renderDeliveries();
}
showState();
refreshState();
window.addEventListener("ownerz:session",refreshState);
window.addEventListener("ownerz:network",function(){/* view change only; session state is re-read, never assumed */refreshState()});
})();
`;

export function platformConsolePage(options: PlatformConsoleOptions = {}): string {
  const enabled = options.platformEnabled !== false;
  const session = options.sessionState ?? "unknown";
  const origin = (options.origin ?? "").replace(/\/+$/, "");
  const preset = BASTION_PLATFORM_PRESET;
  const stateHidden = (name: PlatformConsoleSessionState) =>
    enabled && session === name ? "" : " hidden";
  return `<!doctype html>
<html lang="en">
<head>
${siteHeadHtml({
    page: "Platform",
    description:
      "Ownerz Platform console: private tools for agents. One wallet access, many products. Build a mini-app inside Ownerz or connect your product with the SDK and Connect. Sepolia testnet demo.",
    origin,
    path: "/platform",
  })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CONSOLE_CSS}${NAVBAR_CSS}</style>
</head>
<body>
${navbarHtml("/platform")}
<main class="plat" id="platformConsole" data-net-exempt data-platform-enabled="${enabled}" data-session-state="${session}">
  <p class="eyebrow">// Ownerz Platform · Starknet Sepolia testnet demo</p>
  <h1>Private tools for agents.</h1>
  <p class="lede">The PQC-ready Swiss army knife for humans and agents.</p>
  <p class="lede">One wallet access, many products. Build a mini-app inside Ownerz, or connect your own product through the SDK and Ownerz Connect. Developer-pays, user-pays, or hybrid billing: every charge is quoted first and capped before any debit.</p>
  <p class="muted">PQC-ready by layer, not full PQC: post-quantum where the client and the technology support it today (ML-KEM-768 envelopes, ML-DSA-44 receipts), hybrid in transition, and classical layers (wallet signatures, PKCE, bearer keys) named honestly with no silent downgrade.</p>
  <div class="truth" role="note"><b>Truth strip:</b> Starknet Sepolia testnet demo only. Platform billing spends Sepolia testnet credits and never debits a mainnet balance in this phase. The network pill changes your <em>view</em>; your signed session network changes only when you connect and sign on that network.</div>

  <section class="grid" aria-label="Ways to build">
    <article class="card"><span class="badge">Mini-app inside Ownerz</span><h3 style="margin-top:12px">Build where the wallet already is</h3><p>Ship a manifest mini-app with the <code>@ownerz/miniapp</code> SDK: host detection, wallet connect/sign, payment links, and private channels, with capabilities granted per app. Host embedding and catalog listing are developer preview; direct-link distribution works today.</p></article>
    <article class="card"><span class="badge">SDK + Connect</span><h3 style="margin-top:12px">Connect your own product</h3><p>Register a product below, allowlist exact origins and redirect URIs, and connect users with hosted PKCE authorization at <code>/connect/authorize</code>. Sessions last one hour, carry only approved scopes, and cannot spend past the cap the user approved. Your product sees an opaque subject id, never a wallet, username, or email.</p></article>
    <article class="card"><span class="badge">Billing, quoted and capped</span><h3 style="margin-top:12px">Developer, user, or hybrid</h3><p>Choose who pays per product: the developer, the connected user, or a hybrid split. Per-charge, daily, key, and session caps bound every debit; quote before charge, settle or refund exactly once, signed receipts after.</p></article>
  </section>

  <section class="state warn" id="pfStateGated"${enabled ? " hidden" : ""} aria-label="Platform not enabled">
    <h2>Platform is gated on this deployment</h2>
    <p>Ownerz Platform is not enabled here yet (<code>PLATFORM_ENABLED</code> is off), so product registration, keys, and Connect are unavailable and no credits can be charged. The API answers <code>503 platform_not_enabled</code> until the operator enables the Sepolia testnet demo.</p>
  </section>

  <section class="state" id="pfStateChecking"${stateHidden("unknown")} aria-label="Checking session">
    <h2>Checking your session…</h2>
    <p>Reading your wallet session and the Platform gate. Nothing is charged by opening this page.</p>
  </section>

  <section class="state" id="pfStateSignedOut"${stateHidden("signed-out")} aria-label="Signed out">
    <h2>Connect a Sepolia wallet to open the console</h2>
    <p>Your Starknet wallet is the developer login: no email, no password, no separate account. Connect and sign the Sepolia testnet challenge once (the signature proves ownership; it does not move funds), then register products, issue keys, and test Connect with testnet credits.</p>
    <div class="row"><button type="button" class="btn primary" id="pfConnectBtn">Connect wallet</button>
    <a class="btn" href="/developers">Read the developer guide</a></div>
    <p class="muted">Prefer agents first? MCP OAuth 2.1 is the preferred agent path: URL only, consent with scopes and a spending cap. API keys are the fallback for scripts and CI, referenced as <code>OWNERZ_API_KEY</code> from an environment variable, never pasted into config.</p>
  </section>

  <section class="state bad" id="pfStateMainnet"${stateHidden("mainnet")} aria-label="Mainnet session blocked">
    <h2>Mainnet session: Platform is blocked here</h2>
    <p>You are signed in with a <strong>Starknet mainnet</strong> session. Ownerz Platform is a Sepolia testnet demo in this phase, so product registration, keys, Connect, and platform billing are explicitly blocked for this session. No mainnet balance can be debited by Platform, and nothing on this page will ask your mainnet wallet to sign.</p>
    <p>Changing the network pill changes only your view; it does not switch your signed session. To use the console, switch to Sepolia and sign a fresh Sepolia challenge with the same wallet:</p>
    <div class="row"><button type="button" class="btn primary" id="pfSwitchSepoliaBtn">Switch to Sepolia and sign</button></div>
  </section>

  <section class="state good" id="pfStateSepolia"${stateHidden("sepolia")} aria-label="Sepolia session ready">
    <h2>Sepolia session ready</h2>
    <p>You are signed in on Starknet Sepolia testnet. Products, keys, Connect, and billing below spend testnet credits only.</p>
  </section>

  <div id="pfConsole"${enabled && session === "sepolia" ? "" : " hidden"}>
    <section class="panel" aria-label="Products">
      <h2>Products</h2>
      <p>One developer account, up to 10 products in the testnet demo. Publishable keys identify a product in browsers from allowlisted origins; secret keys are server-to-server only and shown exactly once.</p>
      <div class="fields">
        <label>Selected product<select id="pfProductSelect" aria-label="Selected product"><option value="">Loading products…</option></select></label>
      </div>
      <div class="row">
        <button type="button" class="btn" id="pfReloadProducts">Reload products</button>
        <button type="button" class="btn" id="pfBastionPreset">Load BASTION by Treazury preset</button>
        <button type="button" class="btn" id="pfLoadForEdit">Edit selected product</button>
      </div>
      <p class="status" id="pfProductsStatus" role="status"></p>
      <div id="pfProductList"></div>
      <h3 style="margin-top:22px">Create or update a product</h3>
      <div class="fields">
        <label>Product name<input id="pfName" type="text" maxlength="80" placeholder="BASTION by Treazury" autocomplete="off"></label>
        <label>Slug<small>3-48 chars, lowercase letters, digits, hyphens. Immutable after creation.</small><input id="pfSlug" type="text" maxlength="48" placeholder="bastion" autocomplete="off"></label>
        <label>Billing mode<select id="pfBillingMode" aria-label="Billing mode">
          <option value="developer" selected>Developer pays</option>
          <option value="user">User pays</option>
          <option value="hybrid">Hybrid split</option>
        </select></label>
        <label>Developer share % (hybrid only)<input id="pfShare" type="number" min="1" max="99" step="1" value="50"></label>
        <label>Allowed origins<small>One exact https origin per line, no paths or wildcards. http only on loopback.</small><textarea id="pfOrigins" placeholder="https://bastion-treazury.pages.dev" spellcheck="false"></textarea></label>
        <label>Redirect URIs<small>One exact https URI per line. Connect redirects must match exactly, and the redirect origin must be allowlisted above.</small><textarea id="pfRedirects" placeholder="Confirm the exact callback, e.g. https://bastion-treazury.pages.dev/portal" spellcheck="false"></textarea></label>
        <label>Webhook URL<small>Signed event deliveries. Leave empty until the endpoint is confirmed; do not invent one.</small><input id="pfWebhookUrl" type="url" placeholder="Confirm the exact webhook endpoint" autocomplete="off" spellcheck="false"></label>
        <label>Max charge (credits)<input id="pfMaxCharge" type="number" min="1" max="100000" step="1" value="1000"></label>
        <label>Daily cap (credits)<input id="pfDailyCap" type="number" min="1" max="1000000" step="1" value="10000"></label>
        <label>Storage quota (MB)<input id="pfStorageQuotaMb" type="number" min="1" max="100" step="1" value="10"></label>
        <label>First secret-key cap (credits, creation only)<input id="pfSecretCap" type="number" min="0" max="1000000" step="1" value="10000"></label>
      </div>
      <div class="row"><button type="button" class="btn primary" id="pfProductSubmit">Create product</button></div>
      <p class="status" id="pfProductFormStatus" role="status"></p>
      <p class="muted">Preset values: ${escapeHtml(preset.name)}, slug <code>${escapeHtml(preset.slug)}</code>, developer-pays, origin <code>${escapeHtml(preset.allowed_origins[0])}</code>, caps ${preset.max_charge_credits}/charge and ${preset.daily_cap_credits}/day, 1 MB storage. Redirect and webhook fields stay empty until BASTION confirms the exact endpoints.</p>
    </section>

    <section class="panel" aria-label="Keys">
      <h2>Keys</h2>
      <p>Secret keys (<code>ow_sk_test_…</code>) are stored as a SHA-512 hash plus prefix, shown exactly once in a popup, and cleared from this page when the popup closes. Lists never re-render a secret. A secret key sent from a browser (Origin header present) is rejected: rotate it if it ever shipped to a client.</p>
      <div id="pfKeyList"></div>
      <div class="fields">
        <label>Key kind<select id="pfKeyKind" aria-label="Key kind">
          <option value="secret" selected>Secret key (server only)</option>
          <option value="publishable">Publishable key (browser)</option>
        </select></label>
        <label>Spending cap (credits)<input id="pfKeyCap" type="number" min="0" max="1000000" step="1" value="500"></label>
        <label>Expiry<select id="pfKeyExpiry" aria-label="Key expiry">
          <option value="0" selected>No expiry</option>
          <option value="604800">7 days</option>
          <option value="2592000">30 days</option>
          <option value="7776000">90 days</option>
          <option value="31536000">365 days</option>
        </select></label>
        <label>Rotation grace for old key<select id="pfRotateGrace" aria-label="Rotation grace">
          <option value="0" selected>Revoke immediately</option>
          <option value="3600">Expire in 1 hour</option>
          <option value="86400">Expire in 24 hours</option>
        </select></label>
      </div>
      <fieldset style="border:1px solid var(--line);border-radius:2px;padding:12px 16px;margin:0 0 14px">
        <legend style="padding:0 8px;color:var(--accent);font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase">Scopes</legend>
        ${scopeCheckboxes("pfKeyScope", PLATFORM_SCOPES, ["platform:read"])}
        <p class="muted" style="margin:8px 0 0">Publishable keys can only carry <code>platform:read</code> and <code>connect:start</code>; they can never charge, write storage, or create primitives.</p>
      </fieldset>
      <div class="row"><button type="button" class="btn primary" id="pfCreateKey">Create key</button></div>
      <p class="status" id="pfKeysStatus" role="status"></p>
    </section>

    <section class="panel" aria-label="Connect">
      <h2>Ownerz Connect</h2>
      <p>Hosted PKCE authorization at <code>/connect/authorize</code>: the user approves scopes and a spending cap, your product receives an opaque subject and a one-hour scoped session. PKCE S256 is classical interop required by the standard, named honestly next to the PQC layers.</p>
      <div class="fields">
        <label>Publishable key<small>Public identifier (<code>ow_pk_test_…</code>). Never put a secret key in a browser.</small><input id="pfConnectPk" type="text" placeholder="ow_pk_test_…" autocomplete="off" spellcheck="false"></label>
        <label>Redirect URI<select id="pfConnectRedirect" aria-label="Connect redirect URI"><option value="">Register a redirect URI on the product first</option></select></label>
        <label>Requested session cap<select id="pfConnectCap" aria-label="Connect spending cap">
          <option value="0">0 credits</option>
          <option value="100">100 credits</option>
          <option value="500" selected>500 credits</option>
          <option value="1000">1,000 credits</option>
          <option value="5000">5,000 credits</option>
          <option value="10000">10,000 credits</option>
        </select></label>
      </div>
      <fieldset style="border:1px solid var(--line);border-radius:2px;padding:12px 16px;margin:0 0 14px">
        <legend style="padding:0 8px;color:var(--accent);font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase">Connect scopes</legend>
        ${scopeCheckboxes("pfConnectScope", CONNECT_SCOPES, ["platform:read"])}
      </fieldset>
      <div class="row">
        <button type="button" class="btn" id="pfBuildConnect">Build authorize URL</button>
        <button type="button" class="btn primary" id="pfOpenConnect">Open Connect authorize</button>
      </div>
      <div class="fields">
        <label>Authorize URL<input id="pfAuthorizeUrl" type="text" readonly placeholder="Build the URL to test the hosted consent page" spellcheck="false"></label>
        <label>Code verifier (this test flow only)<small>Store it in your app session in production; exchange the returned code server-side.</small><input id="pfCodeVerifier" type="text" readonly autocomplete="off" spellcheck="false"></label>
      </div>
      <h3>Server exchange snippet (environment variables only)</h3>
      <pre id="pfConnectSnippet"></pre>
      <p class="status" id="pfConnectStatus" role="status"></p>
    </section>

    <section class="panel" aria-label="Billing">
      <h2>Billing operations</h2>
      <div id="pfBillingMeter"></div>
      <div id="pfOpsList"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn" id="pfOpsPrev">Previous</button>
        <span id="pfOpsPageInfo" class="muted"></span>
        <button type="button" class="btn" id="pfOpsNext">Next</button>
      </div>
      <p class="status" id="pfBillingStatus" role="status"></p>
    </section>

    <section class="panel" aria-label="Webhooks">
      <h2>Webhooks</h2>
      <p>Signed deliveries to the product webhook URL. Rotating the webhook secret shows the new secret exactly once and stops the previous secret verifying immediately.</p>
      <div class="row"><button type="button" class="btn" id="pfRotateWebhook">Rotate webhook secret</button></div>
      <div id="pfDeliveryList" style="margin-top:14px"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn" id="pfDelPrev">Previous</button>
        <span id="pfDelPageInfo" class="muted"></span>
        <button type="button" class="btn" id="pfDelNext">Next</button>
      </div>
      <p class="status" id="pfWebhookStatus" role="status"></p>
    </section>

    <section aria-label="Primitive summaries">
      <h2 style="margin-top:28px">Storage, entitlements, channels, payment requests, unlocks</h2>
      <p class="muted">Summaries derive from the product billing operations and caps. User content is never readable from this console, and the console never asks you to paste a secret key: primitive calls run server-side with a product credential or a Connect session.</p>
      <div class="grid" id="pfSummaryGrid"></div>
    </section>
  </div>

  <p class="muted">Docs: <a href="/developers">Developers</a> · <a href="/llms.txt">llms.txt</a> · Platform API health at <code>/api/platform/health</code>. Mini-app SDK <code>@ownerz/miniapp</code> is developer preview; the Platform HTTP API above is the Sepolia testnet surface this console drives.</p>
  ${footerHtml()}
</main>

<div class="pf-secret-backdrop" id="pfSecretBackdrop">
  <div class="pf-secret" role="dialog" aria-modal="true" aria-labelledby="pfSecretTitle">
    <h2 id="pfSecretTitle" style="font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:20px;margin:0 0 10px">Copy now</h2>
    <p style="color:var(--muted)">Shown exactly once. Ownerz stores only a SHA-512 hash and prefix, so this value cannot be shown again. Copy it into a secret store or environment variable now; closing this popup clears it from the page. Never commit it, paste it in chat, or ship a secret key to a browser.</p>
    <div id="pfSecretItems"></div>
    <div class="row" style="margin-top:16px"><button type="button" class="btn primary" id="pfSecretClose">I copied it - close and clear</button></div>
  </div>
</div>
<script>${CONSOLE_JS}</script>
${COPY_SCRIPT}
</body>
</html>`;
}

/**
 * Register GET /platform on the existing Worker app. First paint is
 * resolved server-side (gate + session network) so signed-out,
 * mainnet-blocked, gated, and Sepolia-ready states are correct
 * before any client script runs; the client then reconciles live.
 */
export function mountPlatformConsole(app: Hono<{ Bindings: Env }>): void {
  app.get("/platform", async (c) => {
    const env = c.env as PlatformEnv;
    let sessionState: PlatformConsoleSessionState = "signed-out";
    try {
      const auth = await authenticateSession(env, c.req.raw);
      if (auth) sessionState = auth.network === "starknet-mainnet" ? "mainnet" : "sepolia";
    } catch {
      sessionState = "signed-out";
    }
    return c.html(platformConsolePage({
      origin: new URL(c.req.url).origin,
      platformEnabled: platformEnabled(env),
      sessionState,
    }));
  });
}
