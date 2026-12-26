import { pageShell } from "./payment-links";

// Focused local scorekeeper. Original Ownerz implementation and design.
// State lives only in this browser (localStorage); nothing is uploaded.
export function chinchonScorekeeperPage(): string {
  const body = `<main class="card chinchon">
  <p class="eyebrow">// LOCAL · FREE · NO SIGNUP · NOTHING UPLOADS</p>
  <h1>Chinchon</h1>
  <p class="sub">Scorekeeper for the table. Name each player, play with 2 to 8, saved on this device only.</p>
  <div id="winner" class="winner" hidden></div>
  <section class="panel players-panel" aria-label="Players">
    <div class="panel-head"><h2>Players</h2><span id="playerCount"></span></div>
    <div class="preset-row" role="group" aria-label="How many players">
      <button type="button" class="chip" data-preset="2">2 players</button>
      <button type="button" class="chip" data-preset="3">3</button>
      <button type="button" class="chip" data-preset="4">4</button>
      <button type="button" class="chip" data-preset="6">6</button>
      <button type="button" class="chip" data-preset="8">8 players</button>
      <button type="button" id="addPlayer" class="add-player">+ Add player</button>
    </div>
    <p class="small">Tap a name on any card below to edit it. Names save on this device.</p>
    <p class="small warn" id="nameWarning" role="status" hidden></p>
  </section>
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
    <summary>Rules</summary>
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
.players-panel{padding:14px 16px}
.preset-row{display:flex;flex-wrap:wrap;gap:7px;align-items:stretch}
.preset-row .chip{margin-top:0}
.add-player{width:auto;flex:1 1 150px;min-height:48px;padding:10px 16px;border:1px dashed rgba(159,240,192,.8);background:rgba(20,70,45,.35);color:#eef3ff;border-radius:2px;font-weight:800;font-size:16px;cursor:pointer}
.add-player:disabled{opacity:.45;cursor:default}
.warn{color:#ffd9a0}
.standings{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0}
.player-card{border:1px solid rgba(112,145,255,.4);background:rgba(10,16,48,.62);border-radius:2px;padding:12px;min-height:118px;min-width:0}
.player-card.leader{border-color:#9ff0c0;box-shadow:0 0 0 1px rgba(159,240,192,.35)}
.player-card.out{opacity:.55}
.name-row{display:flex;align-items:center;gap:4px;min-width:0}
.name-input{flex:1;min-width:0;width:100%;background:transparent;border:0;border-bottom:1px dashed rgba(153,176,255,.65);color:#eef3ff;font:inherit;font-weight:800;font-size:18px;padding:6px 2px;border-radius:0}
.name-input:focus{outline:2px solid #99b0ff;outline-offset:1px;border-bottom-color:transparent}
.name-pencil{color:#a9b6d9;font-size:14px;flex:0 0 auto}
.remove-player{width:40px;min-height:44px;flex:0 0 auto;padding:6px;border:1px solid rgba(255,179,179,.45);background:transparent;color:#ffb3b3;border-radius:2px;font-size:18px;cursor:pointer}
.remove-player:disabled{opacity:.3;cursor:default}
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
.chinchon table{border-collapse:collapse;width:100%;min-width:520px}
.chinchon th,.chinchon td{border-bottom:1px solid rgba(112,145,255,.25);padding:9px;text-align:right;overflow-wrap:anywhere}
.chinchon th:first-child,.chinchon td:first-child{text-align:left}
.events{color:#a9b6d9;padding-left:20px}
.inline{display:flex;align-items:center;gap:10px;margin-top:10px}.inline input{width:100px;padding:10px}
.radio{display:flex;gap:9px;align-items:center;min-height:44px}
summary{cursor:pointer;font-weight:800;min-height:44px;display:flex;align-items:center}
@media(max-width:560px){.standings{grid-template-columns:repeat(2,minmax(0,1fr))}.player-card .total{font-size:34px}.name-input{font-size:16px}.entry-top input[type=number]{width:84px}.actions button{flex:1 1 42%}.add-player{flex-basis:100%}}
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
 raw.limit=clamp(raw.limit,10,500,100);raw.players=raw.players.slice(0,8).map(function(p,i){return{id:String(p.id||("p"+(i+1))).slice(0,24),name:String(p.name||("Player "+(i+1))).trim().replace(/\\s+/g," ").slice(0,24)||("Player "+(i+1)),total:clamp(p.total,-500,5000,0),eliminated:!!p.eliminated,rejoins:clamp(p.rejoins,0,99,0)}});
 raw.rounds=Array.isArray(raw.rounds)?raw.rounds.slice(-200):[];raw.events=Array.isArray(raw.events)?raw.events.slice(-60):[];
 raw.winnerIds=Array.isArray(raw.winnerIds)?raw.winnerIds:[];raw.past=Array.isArray(raw.past)?raw.past.slice(-30):[];
 raw.rejoinRule=raw.rejoinRule==="limit-minus-10"?"limit-minus-10":"highest-active";return raw}catch(e){return fresh()}}
var state=load(), draft={}, chinchonId="";
function save(){try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}}
function snapshot(){var core=JSON.parse(JSON.stringify(state));var past=core.past||[];delete core.past;state.past=past.concat([JSON.stringify(core)]).slice(-30)}
function active(){return state.players.filter(function(p){return!p.eliminated})}
function rejoinScore(p){var a=active();if(!p.eliminated||!a.length)return null;return state.rejoinRule==="limit-minus-10"?Math.max(0,state.limit-10):Math.max.apply(null,a.map(function(x){return x.total}))}
function status(t){$("#status").textContent=t}
function cleanName(v,fb){var n=String(v==null?"":v).trim().replace(/\\s+/g," ").slice(0,24);return n||fb}
function duplicateName(){var seen={},dup="";state.players.forEach(function(p){var k=p.name.trim().toLowerCase();if(seen[k]&&!dup)dup=p.name;seen[k]=true});return dup}
function refreshNameWarning(){var dup=duplicateName(),el=$("#nameWarning");el.hidden=!dup;el.textContent=dup?("Two players share the name \\u201c"+dup+"\\u201d. That is allowed, but scores may get confusing. Tap a name to change it."):""}
function nextDefaultName(){var used={};state.players.forEach(function(p){used[p.name.toLowerCase()]=true});for(var n=1;n<=16;n++){if(!used["player "+n])return "Player "+n}return "Player "+(state.players.length+1)}
function makePlayer(){return{id:"p"+Date.now().toString(36)+Math.floor(Math.random()*1e6).toString(36),name:nextDefaultName(),total:0,eliminated:false,rejoins:0}}
function focusName(id){var el=document.querySelector('[data-rename="'+id+'"]');if(el){el.focus();el.select()}}
function setPlayerCount(target){
 target=clamp(target,2,8,state.players.length);
 if(target===state.players.length)return;
 if(target<state.players.length){
   var removing=state.players.slice(target);
   if(!confirm("Remove "+removing.map(function(p){return p.name}).join(", ")+" from the match? Their history columns go too. Undo can bring them back."))return;
   snapshot();var ids={};removing.forEach(function(p){ids[p.id]=true;delete draft[p.id]});
   state.players=state.players.slice(0,target);
   state.rounds.forEach(function(r){removing.forEach(function(p){delete r.scores[p.id]})});
   state.winnerIds=state.winnerIds.filter(function(id){return!ids[id]});
   if(ids[chinchonId])chinchonId="";
   status(state.players.length+" players at the table.");render();return;
 }
 snapshot();var last=null;
 while(state.players.length<target){last=makePlayer();state.players.push(last);draft[last.id]=0}
 status(state.players.length+" players at the table. Tap a name to edit it.");render();
 if(last)focusName(last.id);
}
function render(){
 var a=active(), best=a.length?Math.min.apply(null,a.map(function(p){return p.total})):null;
 $("#limitLabel").textContent="Limit "+state.limit+" · Round "+(state.rounds.length+1);
 $("#roundTitle").textContent=state.winnerIds.length?"Match finished":"Round "+(state.rounds.length+1);
 var winners=state.players.filter(function(p){return state.winnerIds.indexOf(p.id)>=0});
 $("#winner").hidden=!winners.length;
 $("#winner").textContent=winners.length?("Winner: "+winners.map(function(p){return p.name}).join(" and ")+" 🏆"):"";
 $("#playerCount").textContent=state.players.length+" of 8 players";
 document.querySelectorAll("[data-preset]").forEach(function(b){b.setAttribute("aria-pressed",String(Number(b.dataset.preset)===state.players.length))});
 var addBtn=$("#addPlayer");addBtn.disabled=state.players.length>=8;
 addBtn.textContent=state.players.length>=8?"Table full (8 players)":"+ Add player ("+state.players.length+"/8)";
 refreshNameWarning();
 $("#standings").innerHTML=state.players.map(function(p,i){
   var rs=rejoinScore(p);
   return '<article class="player-card'+(!p.eliminated&&p.total===best?" leader":"")+(p.eliminated?" out":"")+'"><div class="name-row"><input class="name-input" data-rename="'+esc(p.id)+'" value="'+esc(p.name)+'" maxlength="24" autocomplete="off" enterkeyhint="done" aria-label="Name for player '+(i+1)+', tap to edit" title="Tap to edit name"><span class="name-pencil" aria-hidden="true">✎</span><button type="button" class="remove-player" data-remove="'+esc(p.id)+'" aria-label="Remove '+esc(p.name)+'" title="Remove player" '+(state.players.length<=2?"disabled":"")+'>×</button></div><div class="total">'+p.total+'</div><div class="meta">'+(p.eliminated?"Out":(p.total===best?"Leading":"Active"))+(p.rejoins?" · rejoins "+p.rejoins:"")+'</div>'+(rs!==null&&!state.winnerIds.length?'<button type="button" class="chip special" data-rejoin="'+esc(p.id)+'">Rejoin at '+rs+'</button>':"")+'</article>';
 }).join("");
 $("#entry").innerHTML=state.winnerIds.length?'<p>Start a new match or undo the last action.</p>':a.map(function(p){
   if(draft[p.id]==null)draft[p.id]=0;
   var chips=SHORTCUTS.map(function(v){return '<button type="button" class="chip" data-score="'+esc(p.id)+':'+v+'" aria-pressed="'+(draft[p.id]===v)+'">'+(v>0?"+"+v:v)+'</button>'}).join("");
   return '<div class="entry-row"><div class="entry-top"><b data-name-for="'+esc(p.id)+'">'+esc(p.name)+'</b><label>Score <input type="number" min="-50" max="200" inputmode="numeric" data-custom="'+esc(p.id)+'" value="'+draft[p.id]+'"></label></div><div class="chips">'+chips+'<button type="button" class="chip special" data-menos="'+esc(p.id)+'">Menos diez</button><button type="button" class="chip special" data-chinchon="'+esc(p.id)+'" aria-pressed="'+(chinchonId===p.id)+'">Chinchon</button></div></div>';
 }).join("");
 $("#saveRound").disabled=!!state.winnerIds.length||!a.length;
 $("#undo").disabled=!state.past.length;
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
 if(t.dataset.preset){setPlayerCount(Number(t.dataset.preset));return}
 if(t.dataset.score){var parts=t.dataset.score.split(":");draft[parts[0]]=Number(parts[1]);render();return}
 if(t.dataset.menos){draft[t.dataset.menos]=-10;status("Menos diez set. Save the round when everyone is in.");render();return}
 if(t.dataset.chinchon){chinchonId=chinchonId===t.dataset.chinchon?"":t.dataset.chinchon;render();return}
 if(t.dataset.limit){snapshot();state.limit=Number(t.dataset.limit);state.events.push("Limit set to "+state.limit+".");render();return}
 if(t.dataset.rejoin){var p=state.players.find(function(x){return x.id===t.dataset.rejoin});var score=rejoinScore(p);if(score===null)return;snapshot();p.total=score;p.eliminated=false;p.rejoins++;state.winnerIds=[];state.events.push(p.name+" rejoins (reenganche) at "+score+".");draft[p.id]=0;status(p.name+" is back in at "+score+".");render();return}
 if(t.dataset.remove){if(state.players.length<=2)return;var rp=state.players.find(function(x){return x.id===t.dataset.remove});if(!confirm("Remove "+(rp?rp.name:"this player")+" from the match? Their history column goes too. Undo can bring them back."))return;snapshot();state.players=state.players.filter(function(x){return x.id!==t.dataset.remove});state.rounds.forEach(function(r){delete r.scores[t.dataset.remove]});delete draft[t.dataset.remove];if(chinchonId===t.dataset.remove)chinchonId="";state.winnerIds=state.winnerIds.filter(function(id){return id!==t.dataset.remove});status((rp?rp.name:"Player")+" removed. "+state.players.length+" players at the table.");render();return}
});
document.addEventListener("focusin",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.rename)t.dataset.oldName=t.value;
});
document.addEventListener("keydown",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.rename&&ev.key==="Enter"){ev.preventDefault();t.blur()}
});
document.addEventListener("input",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.custom){draft[t.dataset.custom]=clamp(t.value,-50,200,0)}
 if(t.dataset&&t.dataset.rename){
   var p=state.players.find(function(x){return x.id===t.dataset.rename});
   if(p){
     var idx=state.players.indexOf(p);
     p.name=cleanName(t.value,"Player "+(idx+1));
     document.querySelectorAll('[data-name-for="'+p.id+'"]').forEach(function(el){el.textContent=p.name});
     refreshNameWarning();save();
   }
 }
});
document.addEventListener("change",function(ev){
 var t=ev.target;
 if(t.dataset&&t.dataset.rename){
   var p=state.players.find(function(x){return x.id===t.dataset.rename});
   if(p){
     var idx=state.players.indexOf(p),old=t.dataset.oldName||"";
     p.name=cleanName(t.value,"Player "+(idx+1));
     if(old&&old!==p.name)state.events=state.events.map(function(e){return e.split(old).join(p.name)});
     status("Name saved: "+p.name+".");
   }
   render();
 }
 if(t.id==="customLimit"){snapshot();state.limit=clamp(t.value,10,500,100);state.events.push("Limit set to "+state.limit+".");render()}
 if(t.name==="rejoin"){snapshot();state.rejoinRule=t.value;render()}
});
$("#addPlayer").addEventListener("click",function(){setPlayerCount(state.players.length+1)});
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
