import { pageShell } from "./payment-links";
import { OwnerzError, type Env } from "./types";
const esc=(s:unknown)=>String(s??"").replace(/[&<>\"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export async function listMarketplace(env:Env,query:string,network:string){
 const q=query.trim().slice(0,128).toLowerCase(); const now=Math.floor(Date.now()/1000);
 const rows=await env.DB.prepare(`SELECT u.id,u.title,u.description,u.preview_text,u.license_terms,u.file_sha256,u.plaintext_size,u.expires_at,u.visibility,u.sale_mode,u.commission_bps,l.currency,l.amount_atomic FROM paid_file_unlocks u JOIN payment_links l ON l.id=u.payment_link_id WHERE u.visibility='listed' AND u.network=? AND u.expires_at>? AND l.status='active' ORDER BY u.created_at DESC LIMIT 100`).bind(network,now).all<Record<string,unknown>>();
 const items=rows.results.filter(r=>!q||JSON.stringify(r).toLowerCase().includes(q)).slice(0,50).map(r=>({id:r.id,url:`/unlock/${r.id}`,title:r.title,description:r.description,preview:r.preview_text,license_terms:r.license_terms,file_sha256:r.file_sha256,size_bytes:r.plaintext_size,expires_at:r.expires_at,visibility:r.visibility,sale_mode:r.sale_mode,commission_percent:Number(r.commission_bps??210)/100,currency:r.currency,amount_atomic:r.amount_atomic}));
 return {items,count:items.length,network};
}
export async function marketplacePage(env:Env,origin:string,query:string,network:string){
 const data=await listMarketplace(env,query,network).catch(()=>({items:[],count:0,network}));
 const cards=data.items.map((i:any)=>`<article class="card"><p class="tag">${esc(i.sale_mode)} · ${esc(i.visibility)}</p><h2>${esc(i.title)}</h2><p>${esc(i.preview||i.description||"Preview available from seller.")}</p><p class="small">SHA-256<br><code>${esc(i.file_sha256||"not declared")}</code></p><p class="small">License: ${esc(i.license_terms||"Seller terms at purchase")} · Commission ${esc(i.commission_percent)}%</p><a class="button" href="${esc(i.url)}">Open listing</a></article>`).join("");
 return pageShell("Marketplace","/marketplace",`<main><p class="tag">// Marketplace</p><h1>Creator files, licensed.</h1><p class="lede">Listed previews are public. Unlisted and private listings open by link or password only.</p><form method="get"><input name="q" value="${esc(query)}" placeholder="Search title or SHA-256" aria-label="Search marketplace"><button>Search</button></form><section class="grid">${cards||'<article class="card"><h2>No listed files yet</h2><p>Create a paid file unlock and choose Listed.</p><a class="button" href="/app?tool=paid_file_unlock">Create listing</a></article>'}</section><p class="small">Sale listings pay size × time + margin. Commission 2.1%. Dispute window 24–48 hours after payment; report with hash and listing URL.</p></main><style>main{max-width:1180px;margin:auto;padding:24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;margin:20px 0}.card{border:1px solid rgba(112,145,255,.35);padding:18px;background:rgba(5,8,18,.55)}form{display:flex;gap:10px}input{flex:1;padding:13px;background:#050812;color:#fff;border:1px solid #445}button,.button{padding:13px 18px;background:#eef3ff;color:#050812;border:0;text-decoration:none;font-weight:700}.tag{letter-spacing:.25em;text-transform:uppercase;color:#9db4ff}.small{font-size:13px;overflow-wrap:anywhere}</style>`);
}
export async function reportMarketplaceDispute(env:Env,id:string,input:Record<string,unknown>){
 if(!/^unlock_[a-f0-9]{32}$/.test(id)) throw new OwnerzError("not_found","Listing not found",404);
 const reason=String(input.reason??"").slice(0,500); if(reason.length<8) throw new OwnerzError("invalid_input","reason is required");
 const until=Math.floor(Date.now()/1000)+48*3600;
 const r=await env.DB.prepare("UPDATE paid_file_unlocks SET dispute_status='reported',dispute_until=? WHERE id=?").bind(until,id).run();
 if(!r.meta.changes) throw new OwnerzError("not_found","Listing not found",404);
 return {status:"dispute_reported",dispute_until:until,note:"Payout release is held for review. Send hash and listing URL only, never file or keys."};
}
