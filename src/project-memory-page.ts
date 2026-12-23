import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";

// Project Memory subroute (/projects). Minimal copy, real board: tasks in
// kanban columns, decisions/docs/milestones beside them, open questions
// as an ask/answer inbox, search, and markdown export. Thin client over
// /api/project-memory/*; the same core serves MCP and HTTP agents.
const CSS = `
:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:#5b70a8;--accent:#99b0ff}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(180deg,rgba(5,7,22,.35),rgba(2,4,10,.92)),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{width:100%;max-width:1240px;margin:auto;padding:0 0 64px;min-width:0}.content{padding:26px 24px 0;min-width:0}
.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0}
h1{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:clamp(26px,4.5vw,42px);line-height:1.15;margin:8px 0 6px;overflow-wrap:break-word}
.lede{color:var(--muted);font-size:16px;line-height:1.55;max-width:62ch}
.panel{border:1px solid rgba(112,145,255,.32);border-radius:2px;background:rgba(5,8,18,.62);backdrop-filter:blur(14px);padding:18px;margin-top:16px}
.panel h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:14px;margin:0 0 12px}
label{display:block;font-size:13px;color:var(--muted);margin:12px 0 6px}
input,select,textarea{width:100%;background:rgba(4,7,26,.62);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:13px 15px;font-size:16px;min-height:48px;font-family:Inter,sans-serif}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.13em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:13px 20px;font-weight:700;cursor:pointer;min-height:48px;margin-top:14px}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
button.small{min-height:40px;padding:8px 12px;margin-top:8px}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.row>*{flex:1 1 180px}.row>button{flex:0 1 auto}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.chip{border:1px solid var(--line);border-radius:2px;background:transparent;color:var(--ink);padding:10px 14px;min-height:44px;margin:0;text-transform:none;letter-spacing:0;font-family:Inter,sans-serif;font-size:14px}
.chip[aria-pressed="true"]{background:rgba(112,145,255,.22);border-color:var(--accent)}
.board{display:grid;grid-template-columns:repeat(5,minmax(210px,1fr));gap:12px;overflow-x:auto;padding-bottom:8px}
.col{border:1px solid rgba(112,145,255,.25);border-radius:2px;background:rgba(4,7,26,.45);padding:12px;min-height:120px}
.col h3{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--accent);margin:0 0 10px}
.card{border:1px solid rgba(112,145,255,.3);border-radius:2px;background:rgba(5,8,18,.72);padding:12px;margin-bottom:10px}
.card b{display:block;font-size:15px;line-height:1.4;overflow-wrap:anywhere}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
@media(max-width:760px){main{padding-bottom:48px}.content{padding:18px 16px 0}.panel{padding:15px}.board{grid-template-columns:repeat(5,minmax(78vw,1fr))}}
`;

const JS = `
const $=(s)=>document.querySelector(s);
const esc=(v)=>String(v??"").replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let projects=[],currentId=null,board=null;
function setStatus(t){$("#status").textContent=t;}
async function api(path,opts={}){
  const r=await fetch(path,{credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...opts});
  const d=await r.json().catch(()=>({}));
  if(r.status===401) throw new Error("Session not detected. Connect your wallet (top right), then reload.");
  if(!r.ok) throw new Error(d.detail||d.message||d.error||("HTTP "+r.status));
  return d;
}
const COLUMNS=[["backlog","Backlog"],["todo","To Do"],["in_progress","In Progress"],["review","Review"],["done","Done"]];
function card(item,actions){
  const meta=[item.priority,item.due_date,(item.labels||[]).join(", ")].filter(Boolean).join(" · ");
  return '<div class="card"><b>'+esc(item.title)+'</b>'+(meta?'<span class="small">'+esc(meta)+'</span>':"")+(actions||"")+"</div>";
}
function renderProjects(){
  $("#projects").innerHTML=projects.map((p)=>
    '<button type="button" class="chip" data-project="'+esc(p.project_id)+'" aria-pressed="'+String(p.project_id===currentId)+'">'
    +esc(p.name)+(p.open_questions?' · '+p.open_questions+" open":"")+"</button>").join("")
    ||'<span class="small">No projects yet. Create one below.</span>';
  document.querySelectorAll("[data-project]").forEach((b)=>b.addEventListener("click",()=>selectProject(b.dataset.project)));
}
async function loadProjects(){
  const d=await api("/api/project-memory/projects?limit=100");
  projects=d.projects;
  if(!currentId&&projects.length) currentId=projects[0].project_id;
  if(currentId&&!projects.some((p)=>p.project_id===currentId)) currentId=projects[0]?.project_id||null;
  renderProjects();
  if(currentId) await loadBoard(); else { $("#boardWrap").hidden=true; }
}
async function selectProject(id){currentId=id;renderProjects();await loadBoard();}
async function loadBoard(){
  board=await api("/api/project-memory/projects/"+encodeURIComponent(currentId)+"/board?limit=100");
  $("#boardWrap").hidden=false;
  $("#boardTitle").textContent=board.project.name;
  $("#boardDesc").textContent=board.project.description||"";
  $("#board").innerHTML=COLUMNS.map(([key,label])=>{
    const items=board.columns[key]||[];
    return '<section class="col"><h3>'+label+" · "+(board.column_counts[key]??items.length)+"</h3>"
      +items.map((item)=>{
        const idx=COLUMNS.findIndex(([k])=>k===key);
        const prev=idx>0?COLUMNS[idx-1][0]:null,next=idx<COLUMNS.length-1?COLUMNS[idx+1][0]:null;
        return card(item,'<div class="row">'
          +(prev?'<button type="button" class="secondary small" data-move="'+esc(item.item_id)+'" data-status="'+prev+'">←</button>':"")
          +(next?'<button type="button" class="secondary small" data-move="'+esc(item.item_id)+'" data-status="'+next+'">→</button>':"")
          +"</div>");
      }).join("")+"</section>";
  }).join("");
  document.querySelectorAll("[data-move]").forEach((b)=>b.addEventListener("click",async()=>{
    try{
      await api("/api/project-memory/items/"+encodeURIComponent(b.dataset.move)+"/move",
        {method:"POST",body:JSON.stringify({status:b.dataset.status})});
      await loadBoard();
    }catch(err){setStatus(err.message);}
  }));
  const section=(id,items,extra)=>{
    $("#"+id).innerHTML=(items||[]).map((item)=>card(item,extra?extra(item):"")).join("")
      ||'<span class="small">Nothing yet.</span>';
  };
  section("decisions",board.decisions);
  section("docs",board.docs);
  section("milestones",board.milestones);
  section("questions",board.questions,(item)=>item.status==="open"
    ?'<label>Answer<input data-answer="'+esc(item.item_id)+'" placeholder="Answer"></label>'
      +'<button type="button" class="small" data-answer-btn="'+esc(item.item_id)+'">Answer</button>'
    :"");
  document.querySelectorAll("[data-answer-btn]").forEach((b)=>b.addEventListener("click",async()=>{
    const input=document.querySelector('[data-answer="'+CSS.escape(b.dataset.answerBtn)+'"]');
    try{
      await api("/api/project-memory/items/"+encodeURIComponent(b.dataset.answerBtn)+"/answer",
        {method:"POST",body:JSON.stringify({answer:input.value})});
      setStatus("Answered.");
      await loadProjects();
    }catch(err){setStatus(err.message);}
  }));
}
$("#createProject").addEventListener("click",async()=>{
  if(!$("#projectName").value.trim()){setStatus("Write a project name first.");$("#projectName").focus();return;}
  try{
    const d=await api("/api/project-memory/projects",{method:"POST",body:JSON.stringify({
      name:$("#projectName").value,description:$("#projectDesc").value})});
    currentId=d.project_id;$("#projectName").value="";$("#projectDesc").value="";
    setStatus("Project created. "+(d.credits_charged?d.credits_charged+" credits charged.":"Free write."));
    await loadProjects();
  }catch(err){setStatus(err.message);}
});
$("#addItem").addEventListener("click",async()=>{
  if(!currentId){setStatus("Create a project first.");return;}
  try{
    const d=await api("/api/project-memory/projects/"+encodeURIComponent(currentId)+"/items",
      {method:"POST",body:JSON.stringify({kind:$("#itemKind").value,title:$("#itemTitle").value,
        body:$("#itemBody").value,labels:$("#itemLabels").value})});
    $("#itemTitle").value="";$("#itemBody").value="";$("#itemLabels").value="";
    setStatus("Added. "+(d.credits_charged?d.credits_charged+" credits charged.":"Free write."));
    await loadProjects();
  }catch(err){setStatus(err.message);}
});
$("#searchBtn").addEventListener("click",async()=>{
  try{
    const q=$("#search").value.trim();if(!q)return;
    const d=await api("/api/project-memory/search?q="+encodeURIComponent(q)+"&limit=50");
    $("#results").innerHTML=d.items.map((item)=>card(item,
      '<span class="small">'+esc(item.kind)+" · "+esc(item.status)+" · "+esc(item.project_name)+"</span>")).join("")
      ||'<span class="small">No matches.</span>';
  }catch(err){setStatus(err.message);}
});
$("#exportBtn").addEventListener("click",async()=>{
  if(!currentId)return;
  try{
    const d=await api("/api/project-memory/projects/"+encodeURIComponent(currentId)+"/export");
    const blob=new Blob([d.markdown],{type:"text/markdown"});
    const a=document.createElement("a");a.href=URL.createObjectURL(blob);
    a.download="project-memory-export.md";a.click();URL.revokeObjectURL(a.href);
    setStatus("Exported "+d.count+" items as backlog-compatible markdown.");
  }catch(err){setStatus(err.message);}
});
window.addEventListener("ownerz:network",()=>{currentId=null;loadProjects().catch((e)=>setStatus(e.message));});
loadProjects().catch((e)=>setStatus(e.message));
`;

export function projectMemoryPage(origin: string): string {
  return `<!doctype html>
<html lang="en"><head>
${siteHeadHtml({ page: "Project Memory", origin, path: "/projects", description: "Account-private project boards for agents and people: tasks, decisions, docs, milestones, questions.", noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}${NAVBAR_CSS}</style></head>
<body><main>
${navbarHtml("/projects")}
<div class="content">
<p class="tag">// Project Memory</p>
<h1>Projects your agents remember.</h1>
<p class="lede">Tasks, decisions, docs, milestones, and questions in one board. 256 KB free, then size×time. Reads, search, and export free. Account-private, not for secrets.</p>
<section class="panel"><h2>Projects</h2><div class="chips" id="projects"></div>
<div class="row"><div><label for="projectName">Project name</label><input id="projectName" maxlength="120" placeholder="e.g. Golden" autocomplete="off"></div>
<div><label for="projectDesc">Description (optional)</label><input id="projectDesc" maxlength="2000" placeholder="What is this project about?" autocomplete="off"></div>
<button type="button" id="createProject">Create project</button></div>
<p class="status" id="status" role="status"></p></section>
<section class="panel" id="boardWrap" hidden><h2 id="boardTitle">Board</h2>
<p class="small" id="boardDesc"></p>
<div class="board" id="board"></div>
<div class="row">
<div><label for="itemKind">Kind</label><select id="itemKind">
<option value="task">Task</option><option value="decision">Decision</option>
<option value="doc">Doc</option><option value="milestone">Milestone</option>
<option value="question">Question</option></select></div>
<div><label for="itemTitle">Title</label><input id="itemTitle" maxlength="200" placeholder="Title"></div>
<div><label for="itemLabels">Labels</label><input id="itemLabels" placeholder="comma, separated"></div>
<button type="button" id="addItem">Add</button>
<button type="button" class="secondary" id="exportBtn">Export .md</button></div>
<label for="itemBody">Body (markdown, optional)</label>
<textarea id="itemBody" rows="3" maxlength="50000"></textarea>
<div class="grid">
<section><h2>Decisions</h2><div id="decisions"></div></section>
<section><h2>Docs</h2><div id="docs"></div></section>
<section><h2>Milestones</h2><div id="milestones"></div></section>
<section><h2>Questions</h2><div id="questions"></div></section>
</div></section>
<section class="panel"><h2>Search</h2>
<div class="row"><div><label for="search">Search this account</label><input id="search" maxlength="200" placeholder="Titles, bodies, labels"></div>
<button type="button" id="searchBtn">Search</button></div>
<div id="results"></div></section>
</div>
${footerHtml()}
</main>
<script>${JS}</script>
</body></html>`;
}
