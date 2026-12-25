import { pageShell } from "./payment-links";

// Focused local scorekeeper. Original Ownerz implementation and design.
// State lives only in this browser (localStorage); nothing is uploaded.
export function chinchonScorekeeperPage(): string {
  const body = `<main class="card chinchon">
  <p class="eyebrow">// LOCAL · FREE · NO SIGNUP · NOTHING UPLOADS</p>
  <h1>Chinchon</h1>
  <p class="sub">Scorekeeper for the table. 2 to 8 players, saved on this device only.</p>
  <div id="winner" class="winner" hidden></div>
  <section aria-label="Standings"><div id="standings" class="standings"></div></section>
  <section class="panel" aria-label="New round">
    <div class="panel-head"><h2 id="roundTitle">Round 1</h2><span id="limitLabel"></span></div>
    <div id="entry"></div>
    <button type="button" id="saveRound" class="save">Save round</button>
    <p class="small">Tap a shortcut or type a custom score. <b>Menos diez</b> sets -10. <b>Chinchon</b> wins the match instantly.</p>
  </section>
  <div class="actions">
    <button type="button" id="undo" class="secondary">Undo</button>
    <button type="button" id="newMatch" class="secondary">New match</button>
    <button type="button" id="copySummary" class="secondary">Copy summary</button>
    <button type="button" id="resetAll" class="secondary danger">Reset all</button>
  </div>
  <p class="status" id="status" role="status">Ready. Your match resumes on this device.</p>
  <details class="panel" id="settings">
    <summary>Players and rules</summary>
    <h3>Players</h3><div id="playerSettings"></div>
    <button type="button" id="addPlayer" class="secondary">Add player</button>
    <h3>Elimination limit</h3>
    <div class="chips" id="limitChips"></div>
    <label class="inline">Custom limit <input id="customLimit" type="number" min="10" max="500" inputmode="numeric"></label>
    <h3>Rejoin (reenganche)</h3>
    <label class="radio"><input type="radio" name="rejoin" value="highest-active"> Rejoin at the highest active total</label>
    <label class="radio"><input type="radio" name="rejoin" value="limit-minus-10"> Rejoin at limit - 10</label>
    <p class="small">A player at or over the limit is out. An eliminated player can rejoin while others are still active, at the score shown on their card.</p>
  </details>
  <section class="panel" aria-label="History">
    <h2>History</h2>
    <div class="table-wrap"><table id="history"></table></div>
    <ul id="events" class="events"></ul>
  </section>
  <p class="small"><a href="/#catalog">All tools</a></p>
</main>
<style>
.chinchon{max-width:980px;margin:0 auto;text-align:left}
.chinchon h1{font-size:clamp(38px,8vw,64px);margin:6px 0 4px}
.chinchon .sub{color:#a9b6d9;margin:0 0 18px}
.standings{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0}
.player-card{border:1px solid rgba(112,145,255,.4);background:rgba(10,16,48,.62);border-radius:2px;padding:14px;min-height:118px}
.player-card.leader{border-color:#9ff0c0;box-shadow:0 0 0 1px rgba(159,240,192,.35)}
.player-card.out{opacity:.55}
.player-card .name{font-weight:800;font-size:18px;overflow-wrap:anywhere}
.player-card .total{font-family:Orbitron,Inter,sans-serif;font-size:42px;line-height:1.1}
.player-card .meta{color:#a9b6d9;font-size:13px}
.panel{border:1px solid rgba(112,145,255,.35);background:rgba(8,12,34,.72);border-radius:2px;padding:16px;margin:14px 0}
.panel-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.panel h2{margin:0 0 12px}.panel h3{margin:18px 0 8px}
.entry-row{border-top:1px solid rgba(112,145,255,.22);padding:12px 0}
.entry-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.entry-top b{font-size:18px;margin-right:auto}
.entry-top input[type=number]{width:92px;font-size:20px;padding:10px}
.chips{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.chip{width:auto;flex:0 1 auto;min-height:44px;min-width:52px;padding:9px 12px;border:1px solid rgba(153,176,255,.55);background:rgba(16,24,64,.8);color:#eef3ff;border-radius:2px;font-weight:700;cursor:pointer}
.chip[aria-pressed=true]{background:#99b0ff;color:#050812}
.chip.special{border-color:rgba(159,240,192,.7)}
.save{width:100%;min-height:56px;font-size:17px;margin-top:14px}
.actions{display:flex;flex-wrap:wrap;gap:9px}.actions button{width:auto;min-height:48px}
.danger{color:#ffb3b3}
.winner{border:1px solid #9ff0c0;background:rgba(20,70,45,.45);padding:18px;border-radius:2px;font-size:22px;font-weight:800;margin:14px 0}
.table-wrap{overflow-x:auto}
.chinchon table{border-collapse:collapse;width:100%;min-width:420px}
.chinchon th,.chinchon td{border-bottom:1px solid rgba(112,145,255,.25);padding:9px;text-align:right}
.chinchon th:first-child,.chinchon td:first-child{text-align:left}
.events{color:#a9b6d9;padding-left:20px}
.player-setting{display:flex;gap:8px;margin:8px 0}.player-setting button{width:auto}.player-setting input{flex:1;min-width:0;padding:11px}
.inline{display:flex;align-items:center;gap:10px;margin-top:10px}.inline input{width:100px;padding:10px}
.radio{display:flex;gap:9px;align-items:center;min-height:44px}
summary{cursor:pointer;font-weight:800;min-height:44px;display:flex;align-items:center}
@media(max-width:560px){.standings{grid-template-columns:repeat(2,1fr)}.player-card .total{font-size:34px}.entry-top input[type=number]{width:84px}.actions button{flex:1 1 42%}}
</style>
<script>
(function(){
"use strict";
var KEY="ownerz.chinchon.v1", SHORTCUTS=[-10,-5,0,5,10,15,20,25,30], LIMITS=[50,70,100,150];
var $=function(s){return document.querySelector(s)};
function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function clamp(v,min,max,fb){var n=Math.trunc(Number(v));return isFinite(n)?Math.min(max,Math.max(min,n)):fb}
function fresh(){return{version:1,game:"chinchon",limit:100,rejoinRule:"highest-active",players:[{id:"p1",name:"Player 1",total:0,eliminated:false,rejoins:0},{id:"p2",name:"Player 2",total:0,eliminated:false,rejoins:0}],rounds:[],events:[],winnerIds:[],past:[]}}
function load(){try{var raw=JSON.parse(localStorage.getItem(KEY)||"null");if(!raw||!Array.isArray(raw.players)||raw.players.length<2)return fresh();
 raw.limit=clamp(raw.limit,10,500,100);raw.players=raw.players.slice(0,8).map(function(p,i){return{id:String(p.id||("p"+(i+1))).slice(0,24),name:String(p.name||("Player "+(i+1))).trim().slice(0,24)||("Player "+(i+1)),total:clamp(p.total,-500,5000,0),eliminated:!!p.eliminated,rejoins:clamp(p.rejoins,0,99,0)}});
 raw.rounds=Array.isArray(raw.rounds)?raw.rounds.slice(-200):[];raw.events=Array.isArray(raw.events)?raw.events.slice(-60):[];
 raw.winnerIds=Array.isArray(raw.winnerIds)?raw.winnerIds:[];raw.past=Array.isArray(raw.past)?raw.past.slice(-30):[];
 raw.rejoinRule=raw.rejoinRule==="limit-minus-10"?"limit-minus-10":"highest-active";return raw}catch(e){return fresh()}}
var state=load(), draft={}, chinchonId="";
function save(){try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}}
function snapshot(){var core=JSON.parse(JSON.stringify(state));var past=core.past||[];delete core.past;state.past=past.concat([JSON.stringify(core)]).slice(-30)}
function active(){return state.players.filter(function(p){return!p.eliminated})}
function rejoinScore(p){var a=active();if(!p.eliminated||!a.length)return null;return state.rejoinRule==="limit-minus-10"?Math.max(0,state.limit-10):Math.max.apply(null,a.map(function(x){return x.total}))}
function status(t){$("#status").textContent=t}
function render(){
 var a=active(), best=a.length?Math.min.apply(null,a.map(function(p){return p.total})):null;
 $("#limitLabel").textContent="Limit "+state.limit+" · Round "+(state.rounds.length+1);
 $("#roundTitle").textContent=state.winnerIds.length?"Match finished":"Round "+(state.rounds.length+1);
 var winners=state.players.filter(function(p){return state.winnerIds.indexOf(p.id)>=0});
 $("#winner").hidden=!winners.length;
 $("#winner").textContent=winners.length?("Winner: "+winners.map(function(p){return p.name}).join(" and ")+" 🏆"):"";
 $("#standings").innerHTML=state.players.map(function(p){
   var rs=rejoinScore(p);
   return '<article class="player-card'+(!p.eliminated&&p.total===best?" leader":"")+(p.eliminated?" out":"")+'"><div class="name">'+esc(p.name)+'</div><div class="total">'+p.total+'</div><div class="meta">'+(p.eliminated?"Out":(p.total===best?"Leading":"Active"))+(p.rejoins?" · rejoins "+p.rejoins:"")+'</div>'+(rs!==null&&!state.winnerIds.length?'<button type="button" class="chip special" data-rejoin="'+esc(p.id)+'">Rejoin at '+rs+'</button>':"")+'</article>';
 }).join("");
 $("#entry").innerHTML=state.winnerIds.length?'<p>Start a new match or undo the last action.</p>':a.map(function(p){
   if(draft[p.id]==null)draft[p.id]=0;
   var chips=SHORTCUTS.map(function(v){return '<button type="button" class="chip" data-score="'+esc(p.id)+':'+v+'" aria-pressed="'+(draft[p.id]===v)+'">'+(v>0?"+"+v:v)+'</button>'}).join("");
   return '<div class="entry-row"><div class="entry-top"><b>'+esc(p.name)+'</b><label>Score <input type="number" min="-50" max="200" inputmode="numeric" data-custom="'+esc(p.id)+'" value="'+draft[p.id]+'"></label></div><div class="chips">'+chips+'<button type="button" class="chip special" data-menos="'+esc(p.id)+'">Menos diez</button><button type="button" class="chip special" data-chinchon="'+esc(p.id)+'" aria-pressed="'+(chinchonId===p.id)+'">Chinchon</button></div></div>';
 }).join("");
 $("#saveRound").disabled=!!state.winnerIds.length||!a.length;
 $("#undo").disabled=!state.past.length;
 $("#playerSettings").innerHTML=state.players.map(function(p){
   return '<div class="player-setting"><input data-rename="'+esc(p.id)+'" value="'+esc(p.name)+'" maxlength="24" aria-label="Player name"><button type="button" class="secondary" data-remove="'+esc(p.id)+'" '+(state.players.length<=2?"disabled":"")+'>Remove</button></div>';
 }).join("");
 $("#addPlayer").disabled=state.players.length>=8;
 $("#limitChips").innerHTML=LIMITS.map(function(v){return '<button type="button" class="chip" data-limit="'+v+'" aria-pressed="'+(state.limit===v)+'">'+v+'</button>'}).join("");
 $("#customLimit").value=state.limit;
 document.querySelectorAll('input[name=rejoin]').forEach(function(r){r.checked=r.value===state.rejoinRule});
 var head='<tr><th>Round</th>'+state.players.map(function(p){return '<th>'+esc(p.name)+'</th>'}).join("")+'</tr>';
 var rows=state.rounds.map(function(r,i){return '<tr><td>'+(i+1)+(r.chinchonId?" ★":"")+'</td>'+state.players.map(function(p){var v=r.scores[p.id];return '<td>'+(v==null?"—":(v>0?"+"+v:v))+(r.eliminatedIds&&r.eliminatedIds.indexOf(p.id)>=0?" out":"")+'</td>'}).join("")+'</tr>'}).join("");
 var totals='<tr><th>Total</th>'+state.players.map(function(p){return '<th>'+p.total+'</th>'}).join("")+'</tr>';
 $("#history").innerHTML=head+(rows||'<tr><td colspan="'+(state.players.length+1)+'">No rounds yet.</td></tr>')+totals;
 $("#events").innerHTML=state.events.slice().reverse().map(function(e){return '<li>'+esc(e)+'</li>'}).join("");
 save();
}
document.addEventListener("click",function(ev){
 var t=ev.target.closest("button");if(!t)return;
 if(t.dataset.score){var parts=t.dataset.score.split(":");draft[parts[0]]=Number(parts[1]);render();return}
 if(t.dataset.menos){draft[t.dataset.menos]=-10;status("Menos diez set. Save the round when everyone is in.");render();return}
 if(t.dataset.chinchon){chinchonId=chinchonId===t.dataset.chinchon?"":t.dataset.chinchon;render();return}
 if(t.dataset.limit){snapshot();state.limit=Number(t.dataset.limit);state.events.push("Limit set to "+state.limit+".");render();return}
 if(t.dataset.rejoin){var p=state.players.find(function(x){return x.id===t.dataset.rejoin});var score=rejoinScore(p);if(score===null)return;snapshot();p.total=score;p.eliminated=false;p.rejoins++;state.winnerIds=[];state.events.push(p.name+" rejoins (reenganche) at "+score+".");draft[p.id]=0;status(p.name+" is back in at "+score+".");render();return}
 if(t.dataset.remove){if(state.players.length<=2)return;if(state.rounds.length&&!confirm("Remove this player and their history column?"))return;snapshot();state.players=state.players.filter(function(x){return x.id!==t.dataset.remove});state.rounds.forEach(function(r){delete r.scores[t.dataset.remove]});render();return}
});
document.addEventListener("input",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.custom){draft[t.dataset.custom]=clamp(t.value,-50,200,0)}
 if(t.dataset&&t.dataset.rename){var p=state.players.find(function(x){return x.id===t.dataset.rename});if(p){p.name=t.value.trim().slice(0,24)||p.name;save()}}
});
document.addEventListener("change",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.rename)render();
 if(t.id==="customLimit"){snapshot();state.limit=clamp(t.value,10,500,100);state.events.push("Limit set to "+state.limit+".");render()}
 if(t.name==="rejoin"){snapshot();state.rejoinRule=t.value;render()}
});
$("#addPlayer").addEventListener("click",function(){if(state.players.length>=8)return;snapshot();var n=state.players.length+1;state.players.push({id:"p"+Date.now().toString(36),name:"Player "+n,total:0,eliminated:false,rejoins:0});render()});
$("#saveRound").addEventListener("click",function(){
 if(state.winnerIds.length)return;snapshot();var scores={},eliminated=[];
 active().forEach(function(p){var v=clamp(draft[p.id]==null?0:draft[p.id],-50,200,0);scores[p.id]=v;p.total+=v});
 if(chinchonId){var w=state.players.find(function(p){return p.id===chinchonId});if(w&&!w.eliminated){state.winnerIds=[w.id];state.events.push(w.name+" made chinchon and wins instantly.")}}
 if(!state.winnerIds.length){state.players.forEach(function(p){if(!p.eliminated&&p.total>=state.limit){p.eliminated=true;eliminated.push(p.id);state.events.push(p.name+" is out at "+p.total+" (limit "+state.limit+").")}})}
 state.rounds.push({scores:scores,chinchonId:chinchonId||undefined,eliminatedIds:eliminated});
 var a=active();
 if(!state.winnerIds.length&&a.length===1&&state.players.length>1){state.winnerIds=[a[0].id];state.events.push(a[0].name+" wins: last player standing.")}
 if(!state.winnerIds.length&&a.length===0){var best=Math.min.apply(null,state.players.map(function(p){return p.total}));state.winnerIds=state.players.filter(function(p){return p.total===best}).map(function(p){return p.id});state.events.push("Everyone reached the limit. Lowest total wins at "+best+".")}
 draft={};var made=chinchonId;chinchonId="";status(made?"Chinchon. Match finished.":"Round saved.");render();
});
$("#undo").addEventListener("click",function(){var prev=state.past[state.past.length-1];if(!prev)return;var past=state.past.slice(0,-1);state=JSON.parse(prev);state.past=past;draft={};chinchonId="";status("Undone.");render()});
$("#newMatch").addEventListener("click",function(){if(!confirm("Start a new match with the same players and limit?"))return;snapshot();state.players.forEach(function(p){p.total=0;p.eliminated=false;p.rejoins=0});state.rounds=[];state.events=[];state.winnerIds=[];draft={};chinchonId="";status("New match. Round 1.");render()});
$("#resetAll").addEventListener("click",function(){if(!confirm("Reset players, scores and history on this device?"))return;state=fresh();draft={};chinchonId="";status("Reset.");render()});
$("#copySummary").addEventListener("click",function(){
 var lines=["Chinchon · limit "+state.limit+" · round "+state.rounds.length].concat(state.players.map(function(p){return p.name+": "+p.total+(p.eliminated?" (out)":"")}));
 if(state.winnerIds.length)lines.push("Winner: "+state.players.filter(function(p){return state.winnerIds.indexOf(p.id)>=0}).map(function(p){return p.name}).join(" and "));
 var text=lines.join("\\n");
 if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(function(){status("Summary copied.")},function(){status(text)});
 else status(text);
});
render();
})();
</script>`;
  return pageShell("Chinchon scorekeeper", "/#catalog", body, { wide: true });
}
