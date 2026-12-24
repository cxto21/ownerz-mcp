import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";

// Secret Vault subroute. Minimal by design: one badge showing the
// actual crypto layer, PQC first, classical only behind an explicit
// labeled opt-in. Private keys live in this tab's memory only and in
// the backup file the user downloads; never in browser storage,
// never sent to Ownerz.
const CSS = `
:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:#5b70a8;--accent:#99b0ff}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(180deg,rgba(5,7,22,.35),rgba(2,4,10,.92)),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{max-width:980px;margin:auto;padding:26px 20px 64px}
.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0}
h1{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:clamp(28px,5vw,42px);margin:8px 0 6px}
.lede{color:var(--muted);font-size:16px;line-height:1.55;max-width:62ch}
.panel{border:1px solid rgba(112,145,255,.32);border-radius:2px;background:rgba(5,8,18,.62);backdrop-filter:blur(14px);padding:18px;margin-top:16px}
.panel h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:14px;margin:0 0 12px}
label{display:block;font-size:13px;color:var(--muted);margin:12px 0 6px}
input,select,textarea{width:100%;background:rgba(4,7,26,.62);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:13px 15px;font-size:16px;min-height:48px;font-family:Inter,sans-serif}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.13em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:13px 20px;font-weight:700;cursor:pointer;min-height:48px;margin-top:14px}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
.badge{display:inline-block;border:1px solid rgba(112,145,255,.55);border-radius:2px;padding:4px 10px;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
.badge.classical{border-color:#fbbf24;color:#fbbf24}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;border-top:1px solid rgba(112,145,255,.22);padding:12px 0}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
.warn{color:#fbbf24}
@media(max-width:760px){main{padding:18px 12px 48px}.panel{padding:15px}}
`;

const JS = `
const $=(s)=>document.querySelector(s);
let recipient=null;
function setStatus(t){$("#status").textContent=t;}
async function api(path,opts={}){
  const r=await fetch(path,{headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...opts});
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.message||d.error||("HTTP "+r.status));
  return d;
}
function policy(){return $("#policy").value;}
function updateBadge(){
  const spec=window.OwnerzSecretVault.VAULT_ALGORITHMS[policy()];
  const b=$("#layerBadge"); b.textContent=spec.badge;
  b.className="badge"+(policy()==="classical"?" classical":"");
  $("#classicalWarn").hidden=policy()!=="classical";
}
$("#policy").addEventListener("change",updateBadge);
$("#genKey").addEventListener("click",async()=>{
  recipient=await window.OwnerzSecretVault.generateVaultRecipient();
  const blob=new Blob([JSON.stringify({ownerz_secret_vault_backup:1,...recipient},null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="ownerz-secret-vault-backup.json";a.click();
  setStatus("Vault key generated in this tab. Backup downloaded: losing it loses the vault. Ownerz never received it.");
});
$("#importKey").addEventListener("change",async(e)=>{
  const f=e.target.files[0]; if(!f)return;
  recipient=JSON.parse(await f.text());
  setStatus("Vault key loaded into this tab memory only.");
});
$("#store").addEventListener("click",async()=>{
  try{
    if(!recipient) throw new Error("Generate or import your vault key first.");
    if(policy()==="classical"&&!$("#classicalOk").checked) throw new Error("Classical needs the explicit opt-in checkbox.");
    const payload={name:$("#name").value,type:$("#type").value,value:$("#value").value};
    const envelope=await window.OwnerzSecretVault.encryptVaultSecret(payload,recipient,policy(),{allowClassicalExplicit:$("#classicalOk").checked});
    const out=await api("/api/secret-vault",{method:"POST",body:JSON.stringify({
      display_name:$("#name").value,secret_type:$("#type").value,retention_days:Number($("#retention").value),
      policy:policy(),allow_classical_explicit:$("#classicalOk").checked,
      not_seed_or_wallet_key:true,envelope})});
    $("#value").value="";
    setStatus("Stored ciphertext only. "+out.badge+" · "+out.credits_charged+" credits charged.");
    await refresh();
  }catch(err){setStatus(err.message);}
});
async function refresh(){
  try{
    const [secrets,grants]=await Promise.all([api("/api/secret-vault"),api("/api/secret-vault/grants")]);
    $("#secrets").innerHTML=secrets.secrets.map(s=>
      '<div class="row"><span><b>'+s.display_name.replace(/[<>&"]/g,"")+'</b> <span class="badge'+(s.layer==="classical"?" classical":"")+'">'+s.badge+'</span><br><span class="small">'+s.secret_id+' · expires '+new Date(s.expires_at*1000).toLocaleDateString()+'</span></span></div>').join("")||'<p class="small">No secrets yet.</p>';
    const pending=grants.grants.filter(g=>g.status==="pending");
    $("#grants").innerHTML=pending.map(g=>
      '<div class="row"><span><b>'+(g.agent_label||"Agent").replace(/[<>&"]/g,"")+'</b> asks unlock <span class="badge'+(g.layer==="classical"?" classical":"")+'">'+g.layer+'</span><br><span class="small">'+g.secret_id+' · max '+g.max_uses+' use(s)</span></span><button type="button" data-grant="'+g.grant_id+'">Approve</button></div>').join("")||'<p class="small">No pending unlock requests.</p>';
    document.querySelectorAll("[data-grant]").forEach(btn=>btn.addEventListener("click",()=>approve(btn.dataset.grant,grants.grants)));
  }catch(err){setStatus(err.message+" Connect your wallet on the home page first.");}
}
async function approve(grantId,grants){
  try{
    if(!recipient) throw new Error("Import your vault key backup first, then approve.");
    const grant=grants.find(g=>g.grant_id===grantId);
    const item=await api("/api/secret-vault/"+grant.secret_id);
    const pol=grant.layer;
    const wrapped=await window.OwnerzSecretVault.rewrapVaultEnvelope(item.envelope,recipient,grant.recipient_public,pol,{allowClassicalExplicit:pol==="classical"});
    await api("/api/secret-vault/grants/"+grantId+"/approve",{method:"POST",body:JSON.stringify({wrapped_envelope:wrapped})});
    setStatus("Approved. The agent can fetch the rewrapped envelope; plaintext never touched Ownerz.");
    await refresh();
  }catch(err){setStatus(err.message);}
}
function updateQuote(){
  const overhead=policy()==="classical"?500:1900;
  const chars=Math.ceil(($("#value").value.length+80)*4/3)+overhead;
  const blocks=Math.max(1,Math.ceil(chars/4096)),periods=Math.ceil(Number($("#retention").value)/30);
  const credits=6+blocks*periods*2;
  $("#vaultQuote").textContent="Quote: "+credits+" credits (~$"+(credits/100).toFixed(2)+" estimated) · ~"+chars.toLocaleString()+" ciphertext characters x "+$("#retention").value+" days. Exact charge uses the actual envelope size.";
}
["value","retention","policy"].forEach(id=>$("#"+id).addEventListener("input",updateQuote));
updateBadge(); updateQuote(); refresh();
`;

export function secretVaultPage(origin: string): string {
  return `<!doctype html>
<html lang="en"><head>
${siteHeadHtml({ page: "Secret Vault", origin, path: "/vault", description: "Client-encrypted secret storage for agents. PQC first, ciphertext only.", noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}${NAVBAR_CSS}</style></head>
<body><main>
${navbarHtml("/vault")}
<p class="tag">// Secret Vault · Secret Storage</p>
<h1>Secrets agents can use. Ownerz cannot read.</h1>
<p class="lede">Encrypted in your browser. Ciphertext only on Ownerz. No seeds, no wallet private keys.</p>
<p><span class="badge" id="layerBadge">PQC · ML-KEM-768</span></p>
<section class="panel"><h2>Vault key</h2>
<p class="small">Generated locally. Backup is your only recovery.</p>
<button type="button" id="genKey">Confirm download backup</button>
<label for="importKey">Import backup</label><input type="file" id="importKey" accept="application/json">
</section>
<section class="panel"><h2>Store secret</h2>
<label for="name">Name (visible metadata)</label><input id="name" maxlength="80" placeholder="OpenRouter key">
<label for="type">Type</label><select id="type"><option value="api_key">API key</option><option value="token">Token</option><option value="password">Password</option><option value="note">Note</option></select>
<label for="value">Value (never sent in plaintext)</label><textarea id="value" rows="3" autocomplete="off"></textarea>
<label for="policy">Crypto layer</label><select id="policy">
<option value="pqc" selected>PQC · ML-KEM-768 (default)</option>
<option value="hybrid">Hybrid · X25519 + ML-KEM-768 (interop)</option>
<option value="classical">Classical · X25519 (explicit opt-in)</option></select>
<p class="small warn" id="classicalWarn" hidden>Classical only, not post-quantum. <label style="display:inline"><input type="checkbox" id="classicalOk" style="width:auto;min-height:auto"> I explicitly choose classical</label></p>
<label for="retention">Retention</label><select id="retention"><option value="30">30 days</option><option value="90">90 days</option><option value="365">365 days</option></select>
<p class="small" id="vaultQuote" role="status"></p><button type="button" id="store">Encrypt + store</button>
<p class="status" id="status" role="status"></p>
</section>
<section class="panel"><h2>Your secrets</h2><div id="secrets"></div></section>
<section class="panel"><h2>Secret Storage</h2>
<p class="small">Optional BYOK provider keys and accesses, sealed in your browser to your ML-KEM-768 recovery key. Ciphertext only, priced size x retention, deleted at expiry. Unlock in the Private Agent or chats after your wallet signs; extend here or in the Expiry Center. TLS hybrid X25519MLKEM768 where negotiated; envelope PQC, wallet signature classical.</p>
<div id="secretStorage"></div><p class="status" id="storageStatus" role="status"></p></section>
<section class="panel"><h2>Agent unlock requests</h2><div id="grants"></div></section>
${footerHtml()}
</main>
<script src="/assets/secret-vault.js"></script>
<script>${JS}</script>
<script>
(async () => {
  const box = document.getElementById("secretStorage");
  const status = document.getElementById("storageStatus");
  async function api(path, opts) {
    const res = await fetch(path, Object.assign({ credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json", "x-ownerz-csrf": "1" } }, opts || {}));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || data.title || ("Request failed (" + res.status + ")"));
    return data;
  }
  async function render() {
    try {
      const data = await api("/api/secret-storage");
      box.innerHTML = "";
      if (!data.items || !data.items.length) {
        box.innerHTML = '<p class="small">Nothing saved yet. Save a provider key from the Private Agent Parameters.</p>';
        return;
      }
      for (const item of data.items) {
        const row = document.createElement("div"); row.className = "row";
        const text = document.createElement("span"); text.className = "small";
        text.textContent = (item.label || item.kind) + " · " + item.kind
          + (item.provider_id ? " · " + item.provider_id : "")
          + " · expires " + new Date(item.expires_at * 1000).toLocaleDateString();
        const extend = document.createElement("button"); extend.type = "button"; extend.className = "secondary"; extend.textContent = "Extend 30d";
        extend.addEventListener("click", async () => {
          try {
            const quote = await api("/api/secret-storage/" + item.id + "/extend", { method: "POST", body: JSON.stringify({ days: 30, quote_only: true }) });
            if (!confirm("Extend 30 days for " + quote.credits + " credits (size x retention)?")) return;
            await api("/api/secret-storage/" + item.id + "/extend", { method: "POST", body: JSON.stringify({ days: 30 }) });
            status.textContent = "Extended."; render();
          } catch (e) { status.textContent = e.message; }
        });
        const del = document.createElement("button"); del.type = "button"; del.className = "secondary"; del.textContent = "Delete";
        del.addEventListener("click", async () => {
          if (!confirm("Delete this Secret Storage item? The ciphertext is removed and cannot be recovered.")) return;
          try { await api("/api/secret-storage/" + item.id, { method: "DELETE" }); status.textContent = "Deleted."; render(); }
          catch (e) { status.textContent = e.message; }
        });
        row.append(text, extend, del); box.append(row);
      }
    } catch (e) { box.innerHTML = '<p class="small">Connect your wallet to see Secret Storage.</p>'; }
  }
  render();
})();
</script>

</body></html>`;
}
