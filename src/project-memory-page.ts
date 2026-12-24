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
.card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.display-id{font-family:"IBM Plex Mono",monospace;font-size:11px;font-weight:700;letter-spacing:.12em;color:var(--accent);border:1px solid rgba(112,145,255,.45);padding:3px 8px;border-radius:2px}
button.copy-id{min-height:36px;padding:6px 10px;margin:0;font-size:10px}
.card details{margin-top:8px}.card summary{cursor:pointer;min-height:36px;display:flex;align-items:center;font-size:13px;color:var(--accent)}
.item-detail{border-top:1px solid rgba(112,145,255,.18);margin-top:6px;padding-top:8px}
.item-detail code{overflow-wrap:anywhere;font-size:12px;color:var(--muted)}
.item-detail pre{white-space:pre-wrap;overflow-wrap:anywhere;font-family:Inter,sans-serif;font-size:13px;line-height:1.55;color:var(--muted);margin:8px 0}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.project-card{display:block;border:1px solid rgba(112,145,255,.3);border-radius:2px;background:rgba(5,8,18,.72);padding:14px}
.project-card a{color:var(--ink);text-decoration:none}.project-card a:hover{text-decoration:underline}
.card.focused{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
a.btn{display:inline-flex;align-items:center;min-height:44px;padding:10px 14px;border:1px solid var(--line);border-radius:2px;color:var(--ink);text-decoration:none;font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.1em;font-size:11px}
@media(max-width:760px){main{padding-bottom:48px}.content{padding:18px 16px 0}.panel{padding:15px}.board{grid-template-columns:repeat(5,minmax(78vw,1fr))}}
`;


export function projectMemoryPage(origin: string, focusedId?: string): string {
  return `<!doctype html>
<html lang="en"><head>
${siteHeadHtml({ page: focusedId ? "Project" : "Project Memory", origin, path: focusedId ? `/projects/${encodeURIComponent(focusedId)}` : "/projects", description: "Account-private project boards for agents and people: tasks, decisions, docs, milestones, questions.", noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}${NAVBAR_CSS}</style></head>
<body><main>
${navbarHtml("/projects")}
<div class="content">
<p class="tag">// Project Memory</p>
<h1>${focusedId ? "Your project." : "Projects your agents remember."}</h1>
<p class="lede">Tasks, decisions, docs, milestones, and questions in one board. 256 KB free, then size×time. Reads, search, and export free. Account-private, not for secrets.</p>
<section class="panel" id="listPanel"><h2>Projects</h2>
<label for="projectFilter">Find by name or ID</label>
<input id="projectFilter" maxlength="200" placeholder="PROJECT-1, name, or project id" autocomplete="off">
<div class="grid" id="projects" style="margin-top:12px"></div>
<div class="row"><div><label for="projectName">Project name</label><input id="projectName" maxlength="120" placeholder="e.g. Golden" autocomplete="off"></div>
<div><label for="projectDesc">Description (optional)</label><input id="projectDesc" maxlength="2000" placeholder="What is this project about?" autocomplete="off"></div>
<button type="button" id="createProject">Create project</button></div>
<p class="status" id="status" role="status"></p></section>
<section class="panel" id="boardWrap" hidden><p><a class="btn" href="/projects">← All projects</a></p><h2 id="boardTitle">Board</h2>
<p id="boardMeta"></p>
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
<div class="row"><div><label for="search">Search this account</label><input id="search" maxlength="200" placeholder="TASK-1, titles, bodies, labels"></div>
<button type="button" id="searchBtn">Search</button></div>
<div id="results"></div></section>
</div>
${footerHtml()}
</main>
<script src="/assets/project-memory.js?v=0.32.98"></script>
</body></html>`;
}
