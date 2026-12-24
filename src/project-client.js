const $=(s)=>document.querySelector(s);
const esc=(v)=>String(v??"").replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let projects=[],currentId=null,board=null;
const FOCUSED_ID=decodeURIComponent(location.pathname.replace(/^\/projects\/?/,"")).split("/")[0]||null;
if(FOCUSED_ID){document.addEventListener("DOMContentLoaded",()=>{const l=$("#listPanel");if(l)l.hidden=true;});}
const FOCUS_ITEM=new URLSearchParams(location.search).get("item")||location.hash.replace("#","")||null;
function setStatus(t){$("#status").textContent=t;}
async function api(path,opts={}){
  const r=await fetch(path,{credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...opts});
  const d=await r.json().catch(()=>({}));
  if(r.status===401){
    const back=encodeURIComponent(location.pathname+location.search);
    const err=new Error("Sign in with your wallet to open this project. The link is an identifier, not a key.");
    err.signin="/?returnTo="+back+"#walletPanel";
    throw err;
  }
  if(!r.ok) throw new Error(d.detail||d.message||d.error||("HTTP "+r.status));
  return d;
}
const COLUMNS=[["backlog","Backlog"],["todo","To Do"],["in_progress","In Progress"],["review","Review"],["done","Done"]];
function displayId(item){
  return item.display_id || ((item.kind||"item").toUpperCase()+"-"+String(item.item_id||"").replace(/^[a-z]+_/,"").slice(0,8).toUpperCase());
}
function card(item,actions){
  const meta=[item.priority,item.due_date,(item.labels||[]).join(", ")].filter(Boolean).join(" · ");
  const id=displayId(item);
  return '<div class="card'+(FOCUS_ITEM&&id.toUpperCase()===FOCUS_ITEM.toUpperCase()?" focused":"")+'" data-display-id="'+esc(id)+'"><div class="card-head"><span class="display-id">'+esc(id)+'</span>'
    +'<button type="button" class="secondary copy-id" data-copy-id="'+esc(id)+'" aria-label="Copy ID '+esc(id)+'">Copy ID</button></div>'
    +'<b>'+esc(item.title)+'</b>'+(meta?'<span class="small">'+esc(meta)+'</span>':"")
    +'<details data-detail="'+esc(item.item_id)+'"><summary>Details · '+esc(id)+'</summary>'
    +'<div class="item-detail"><span class="small">ID <b>'+esc(id)+'</b><br>item_id <code>'+esc(item.item_id)+'</code>'
    +(item.status?'<br>Status '+esc(item.status):"")+'</span><div data-detail-body></div></div></details>'
    +(actions||"")+"</div>";
}
function bindCards(root){
  (root||document).querySelectorAll("[data-copy-id]").forEach((b)=>{
    if(b.dataset.bound)return;b.dataset.bound="1";
    b.addEventListener("click",async()=>{
      const id=b.dataset.copyId;
      const label=b.textContent;
      try{await navigator.clipboard.writeText(id);b.textContent="Copied";setStatus("Copied "+id);}
      catch{setStatus("Copy: "+id);}
      setTimeout(()=>{b.textContent=label;},1600);
    });
  });
  (root||document).querySelectorAll("details[data-detail]").forEach((d)=>{
    if(d.dataset.bound)return;d.dataset.bound="1";
    d.addEventListener("toggle",async()=>{
      if(!d.open||d.dataset.loaded)return;
      const host=d.querySelector("[data-detail-body]");
      host.innerHTML='<span class="small">Loading…</span>';
      try{
        const item=await api("/api/project-memory/items/"+encodeURIComponent(d.dataset.detail));
        d.dataset.loaded="1";
        host.innerHTML='<span class="small">ID <b>'+esc(displayId(item))+'</b> · item_id <code>'+esc(item.item_id)+'</code></span>'
          +(item.body?'<pre>'+esc(item.body)+'</pre>':'<p class="small">No body.</p>')
          +((item.acceptance_criteria||[]).length?'<span class="small">Acceptance: '+esc(item.acceptance_criteria.join(" · "))+'</span>':"")
          +(item.answer?'<pre>'+esc(item.answer)+'</pre>':"");
      }catch(err){host.innerHTML='<span class="small">'+esc(err.message)+'</span>';}
    });
  });
}
function projectDisplay(p){return p.display_id||"PROJECT";}
function renderProjects(){
  const q=($("#projectFilter")?.value||"").trim().toLowerCase();
  const visible=projects.filter((p)=>!q||p.name.toLowerCase().includes(q)
    ||projectDisplay(p).toLowerCase().includes(q)||p.project_id.toLowerCase().includes(q));
  $("#projects").innerHTML=visible.map((p)=>
    '<article class="project-card"><div class="card-head"><span class="display-id">'+esc(projectDisplay(p))+"</span>"
    +'<button type="button" class="secondary copy-id" data-copy-id="'+esc(projectDisplay(p))+'">Copy ID</button>'
    +'<button type="button" class="secondary copy-id" data-copy-id="'+esc(location.origin+(p.direct_path||("/projects/"+p.project_id)))+'">Copy link</button></div>'
    +'<b><a href="'+esc(p.direct_path||("/projects/"+encodeURIComponent(p.project_id)))+'">'+esc(p.name)+"</a></b>"
    +'<span class="small">'+(p.item_count??0)+" items"+(p.open_questions?' · '+p.open_questions+" open questions":"")
    +(p.description?" · "+esc(p.description):"")+"</span>"
    +'<div class="row"><a class="btn" href="'+esc(p.direct_path||("/projects/"+encodeURIComponent(p.project_id)))+'">Open project</a></div></article>').join("")
    ||'<span class="small">No projects match. Create one below.</span>';
  bindCards($("#projects"));
}
async function loadProjects(){
  const d=await api("/api/project-memory/projects?limit=100");
  projects=d.projects;
  if(FOCUSED_ID){
    // Focused route: resolve the opaque id (or PROJECT-n) in account scope.
    const found=projects.find((p)=>p.project_id===FOCUSED_ID
      ||projectDisplay(p).toUpperCase()===FOCUSED_ID.toUpperCase());
    currentId=found?found.project_id:FOCUSED_ID;
  } else if(!currentId&&projects.length) currentId=projects[0].project_id;
  renderProjects();
  if(currentId) await loadBoard(); else { $("#boardWrap").hidden=true; }
}
async function loadBoard(){
  board=await api("/api/project-memory/projects/"+encodeURIComponent(currentId)+"/board?limit=100");
  $("#boardWrap").hidden=false;
  $("#boardTitle").textContent=board.project.name;
  $("#boardMeta").innerHTML='<span class="display-id">'+esc(projectDisplay(board.project))+"</span> "
    +'<button type="button" class="secondary copy-id" data-copy-id="'+esc(projectDisplay(board.project))+'">Copy ID</button> '
    +'<button type="button" class="secondary copy-id" data-copy-id="'+esc(location.origin+(board.project.direct_path||("/projects/"+board.project.project_id)))+'">Copy link</button>'
    +' <span class="small">Owner sign-in required; the link alone opens nothing.</span>';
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
  bindCards($("#board"));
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
  bindCards($("#boardWrap"));
  if(FOCUS_ITEM){
    const el=document.querySelector('[data-display-id="'+CSS.escape(FOCUS_ITEM.toUpperCase())+'"]')
      ||[...document.querySelectorAll("[data-display-id]")].find((n)=>n.dataset.displayId.toUpperCase()===FOCUS_ITEM.toUpperCase());
    if(el){el.scrollIntoView({block:"center"});const det=el.querySelector("details");if(det)det.open=true;}
  }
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
    setStatus("Added "+(d.display_id||"item")+". "+(d.credits_charged?d.credits_charged+" credits charged.":"Free write."));
    await loadProjects();
  }catch(err){setStatus(err.message);}
});
$("#searchBtn").addEventListener("click",async()=>{
  try{
    const q=$("#search").value.trim();if(!q)return;
    const scope=FOCUSED_ID&&currentId?"&project_id="+encodeURIComponent(currentId):"";
    const d=await api("/api/project-memory/search?q="+encodeURIComponent(q)+"&limit=50"+scope);
    $("#results").innerHTML=(d.projects||[]).map((p)=>'<div class="card"><span class="display-id">'
      +esc(projectDisplay(p))+'</span> <b><a href="'+esc(p.direct_path||("/projects/"+encodeURIComponent(p.project_id)))+'">'
      +esc(p.name)+"</a></b></div>").join("")
      +d.items.map((item)=>card(item,
      '<span class="small">'+esc(item.kind)+" · "+esc(item.status)+" · "+esc(item.project_name)+"</span>")).join("")
      ||'<span class="small">No matches.</span>';
    bindCards($("#results"));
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
function showError(e){
  if(e.signin){$("#status").innerHTML=esc(e.message)+' <a href="'+esc(e.signin)+'">Connect wallet</a>';}
  else setStatus(e.message);
}
$("#projectFilter")?.addEventListener("input",renderProjects);
window.addEventListener("ownerz:network",()=>{if(!FOCUSED_ID)currentId=null;loadProjects().catch(showError);});
loadProjects().catch(showError);
