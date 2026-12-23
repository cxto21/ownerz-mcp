import { pageShell } from "./payment-links";
import { OwnerzError, type AuthContext, type Env } from "./types";
const now=()=>Math.floor(Date.now()/1000); const id=(p:string)=>`${p}_${crypto.randomUUID().replaceAll("-","")}`;
export const BLIND_RELAY_ALG="ownerz.blind-relay.v1.ml-kem-768+aes-256-gcm+hkdf-sha512";
export async function registerBlindNode(env:Env,auth:AuthContext,input:Record<string,unknown>){
 const key=String(input.public_key??""); if(key.length<100||key.length>10000) throw new OwnerzError("invalid_input","ML-KEM-768 public_key required");
 const nodeId=id("node"),ts=now();
 await env.DB.prepare("INSERT INTO blind_relay_nodes (id,account_id,public_key,alg,created_at,last_seen_at) VALUES (?,?,?,?,?,?)").bind(nodeId,auth.accountId,key,BLIND_RELAY_ALG,ts,ts).run();
 return {node_id:nodeId,alg:BLIND_RELAY_ALG,note:"Ownerz routes ciphertext only. Private key stays on your node."};
}
export async function sendBlindMessage(env:Env,auth:AuthContext,input:Record<string,unknown>){
 const nodeId=String(input.node_id??""),ciphertext=String(input.ciphertext??"");
 if(!/^node_[a-f0-9]{32}$/.test(nodeId)||ciphertext.length<20||ciphertext.length>350000) throw new OwnerzError("invalid_input","node_id and bounded ciphertext chunk required");
 const node=await env.DB.prepare("SELECT id FROM blind_relay_nodes WHERE id=? AND revoked_at IS NULL").bind(nodeId).first();
 if(!node) throw new OwnerzError("not_found","Node not found",404);
 const msg=id("relay"),ts=now();
 await env.DB.prepare("INSERT INTO blind_relay_messages (id,node_id,ciphertext,alg,created_at,expires_at) VALUES (?,?,?,?,?,?)").bind(msg,nodeId,ciphertext,BLIND_RELAY_ALG,ts,ts+3600).run();
 return {message_id:msg,expires_at:ts+3600,ciphertext_only:true};
}
export async function pollBlindMessages(env:Env,auth:AuthContext,nodeId:string){
 const rows=await env.DB.prepare("SELECT m.id,m.ciphertext,m.alg,m.expires_at FROM blind_relay_messages m JOIN blind_relay_nodes n ON n.id=m.node_id WHERE m.node_id=? AND n.account_id=? AND m.delivered_at IS NULL AND m.expires_at>? ORDER BY m.created_at LIMIT 20").bind(nodeId,auth.accountId,now()).all();
 if(rows.results.length) await env.DB.prepare("UPDATE blind_relay_messages SET delivered_at=? WHERE node_id=? AND delivered_at IS NULL").bind(now(),nodeId).run();
 await env.DB.prepare("UPDATE blind_relay_nodes SET last_seen_at=? WHERE id=? AND account_id=?").bind(now(),nodeId,auth.accountId).run();
 return {messages:rows.results,count:rows.results.length};
}
export function blindRelayPage(){return pageShell("Blind Relay","/blind-relay",`<main><p class="tag">// Blind Relay</p><h1>Zero plaintext relay.</h1><p class="lede">Your browser or PC node holds the private key. Ownerz routes ML-KEM-768 + AES-256-GCM ciphertext only.</p><article class="card"><h2>Browser node MVP</h2><p>Register a node key, keep this tab open, poll encrypted jobs. Metadata such as timing and size remains visible; content does not.</p><button id="reg">Register browser node</button><p id="out" class="small"></p></article></main><style>main{max-width:900px;margin:auto;padding:24px}.card{border:1px solid rgba(112,145,255,.35);padding:20px}.tag{letter-spacing:.25em;color:#9db4ff}button{padding:13px 18px;background:#eef3ff;border:0;font-weight:700}.small{overflow-wrap:anywhere}</style><script>document.getElementById('reg').onclick=async()=>{const out=document.getElementById('out');out.textContent='Loading PQC module…';try{const r=await fetch('/api/blind-relay/nodes',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({public_key:await window.OwnerzBlindRelayPublicKey()})});out.textContent=JSON.stringify(await r.json())}catch(e){out.textContent='Connect wallet and enable the browser node module first.'}};</script>`)}
