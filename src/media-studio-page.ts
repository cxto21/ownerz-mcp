import { pageShell } from "./payment-links";

// Media Studio: capture + edit run locally in the browser (native APIs,
// no dependency, no upload). Saving reuses the Paid File Unlock encrypted
// storage (AES-256-GCM chunks client-side, key escrow declared there).
// Layout (owner-chosen combination): Studio Canvas base (slim kind rail,
// large central preview, right inspector, compact top open-media), filter
// filmstrip with live thumbnails below the preview, and polished adjust
// sliders / trim timeline bars in staggered glass inspector cards.
export function mediaStudioPage(): string {
  const body = `<main class="card ms">
<div class="studio-top">
<div class="studio-title">
<p class="eyebrow">// Media Studio · LOCAL</p>
<h1>Capture. Edit. Keep it yours.</h1>
<p class="small">Camera and microphone start only when you tap. Nothing uploads while you capture or edit.
Real type verified from bytes. Local work free; saving is encrypted storage priced
size x retention, quoted first. Caps: photo 10 MiB/40 MP · video 50 MiB/5 min (record 60s) ·
audio 25 MiB/5 min · save 5 MiB. Exports: PNG/JPEG/WebP · WebM video · WAV audio.</p>
</div>
<div class="studio-open">
<div id="mediaDropzone" class="media-dropzone" role="button" tabindex="0"
aria-label="Open media: drop one photo, video, or audio file, or press Enter to browse">
<span class="dz-icon" aria-hidden="true">&#8593;</span>
<span class="dz-text"><strong>Open media</strong>
<small>JPG PNG WEBP GIF · MP4 MOV WEBM · MP3 WAV OGG FLAC</small></span>
<button type="button" id="chooseMedia" class="secondary">Browse</button>
<input id="openMedia" type="file" hidden
accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/ogg,audio/flac,.jpg,.jpeg,.png,.webp,.gif,.mp4,.mov,.webm,.mp3,.wav,.ogg,.flac">
</div>
<p id="mediaFileMeta" class="small file-meta" role="status">No file selected.</p>
<div class="top-actions">
<button type="button" id="camBtn" class="secondary">Enable camera</button>
<button type="button" id="micBtn" class="secondary">Enable microphone</button>
<button type="button" id="stopTracks" class="secondary" disabled>Stop</button>
</div>
</div>
</div>

<section id="toolFocus" aria-label="Selected media tool" hidden><h2 id="toolFocusTitle"></h2><p id="toolFocusHint" class="small"></p></section>
<section id="editTask" aria-label="Agent-prepared edit task" hidden>
<h2>Agent-prepared edit task</h2>
<p id="editTaskTitle" class="status" role="status"></p>
<p id="editTaskInstructions"></p>
<p id="editTaskMeta" class="small"></p>
<p class="small">This is a bearer link: share it like a key. It expires, and completes once.
Ownerz and your agent cannot see your camera, microphone, or file. They receive metadata
only when you finish, plus the unlock link if you choose to save one. You can change every setting.</p>
<div class="row">
<button type="button" id="editTaskCancel" class="secondary">Cancel this task</button>
</div>
<p id="editTaskStatus" class="status" role="status"></p>
</section>

<div class="studio-grid">
<nav class="rail" aria-label="Media kind">
<button type="button" class="rail-btn is-active" data-kind="photo" aria-pressed="true"><span aria-hidden="true">&#9635;</span>Photo</button>
<button type="button" class="rail-btn" data-kind="video" aria-pressed="false"><span aria-hidden="true">&#9654;</span>Video</button>
<button type="button" class="rail-btn" data-kind="audio" aria-pressed="false"><span aria-hidden="true">&#9836;</span>Audio</button>
</nav>

<div class="canvas-col">
<div class="stage" id="stage">
<p id="fileInfo" class="status stage-status" role="status">No file yet. Open media, or enable camera/mic.</p>
<video id="preview" playsinline muted hidden></video>
<canvas id="photoCanvas" hidden></canvas>
<video id="videoEl" controls playsinline hidden></video>
<div id="audioStage" hidden>
<canvas id="wave" width="880" height="140"></canvas>
<audio id="audioEl" controls></audio>
</div>
</div>
<div class="filmstrip-wrap" id="filmstripWrap" hidden>
<p class="strip-label">Filters</p>
<div class="filmstrip" id="presets" role="group" aria-label="Photo filter presets"></div>
<div class="filmstrip" id="vFilmstrip" role="group" aria-label="Video filter presets" hidden></div>
</div>
</div>

<aside class="inspector" aria-label="Inspector">
<section class="insp-card" aria-label="Capture">
<h2>Capture</h2>
<p id="recState" class="status" role="status">Camera and microphone are off.</p>
<div class="grid2">
<label>Camera<select id="camSel"><option value="">Default</option></select></label>
<label>Microphone<select id="micSel"><option value="">Default</option></select></label>
<label class="wide">Facing<select id="facing"><option value="environment">Back camera</option><option value="user">Front camera</option></select></label>
<p class="small timer">Timer <span id="timer">0.0s</span></p>
</div>
<div class="btn-row">
<button type="button" id="photoBtn" disabled>Take photo</button>
<button type="button" id="videoBtn" disabled>Record video</button>
<button type="button" id="audioBtn" disabled>Record audio</button>
<button type="button" id="stopRec" class="secondary" disabled>Stop recording</button>
</div>
</section>

<section class="insp-card" aria-label="Editor">
<h2>Adjust</h2>
<div id="photoEd" hidden>
<div class="grid sliders" id="sliders"></div>
<div class="btn-row">
<button type="button" data-rot="-90" class="secondary">Rotate left</button>
<button type="button" data-rot="90" class="secondary">Rotate right</button>
<button type="button" id="flipBtn" class="secondary">Flip</button>
</div>
<div class="grid2">
<label>Resize width<input id="resizeW" type="number" min="16" max="8000" placeholder="Original"></label>
<label>Crop % center<input id="cropPct" type="number" min="10" max="100" value="100"></label>
<label>Quality %<input id="photoQuality" type="number" min="10" max="100" value="92"></label>
<label>Export<select id="photoFmt"><option value="image/png">PNG</option><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option></select></label>
<label>Watermark text<input id="watermarkText" maxlength="60" placeholder="Optional"></label>
<label>Blur region X %<input id="blurX" type="number" min="0" max="95" placeholder="Off"></label>
<label>Blur Y %<input id="blurY" type="number" min="0" max="95" placeholder="Off"></label>
<label>Blur width %<input id="blurW" type="number" min="1" max="100" placeholder="Off"></label>
<label>Blur height %<input id="blurH" type="number" min="1" max="100" placeholder="Off"></label>
</div>
<button type="button" id="photoExport" class="export-btn">Export photo</button>
<p class="small">Re-encoded on export: EXIF/metadata stripped. Aspect ratio preserved; crop only when you set it. Blur region is manual (no face detection).</p>
</div>
<div id="videoEd" hidden>
<div class="timeline" aria-hidden="true"><div class="timeline-fill" id="vTimelineFill"></div></div>
<label class="trim-bar">Trim start <output id="vStartOut">0.0s</output>
<input id="vTrimStart" type="range" min="0" max="100" step="0.1" value="0"></label>
<label class="trim-bar">Trim end <output id="vEndOut"></output>
<input id="vTrimEnd" type="range" min="0" max="100" step="0.1" value="100"></label>
<div class="grid2">
<label>Trim start (s)<input id="vStart" type="number" min="0" step="0.1" value="0"></label>
<label>Trim end (s)<input id="vEnd" type="number" min="0" step="0.1"></label>
<label>Filter<select id="vFilter"><option value="none">None</option><option value="grayscale(1)">Mono</option><option value="sepia(.7)">Sepia</option><option value="saturate(1.6)">Vivid</option><option value="contrast(1.25)">Contrast</option></select></label>
<label>Volume<input id="vVol" type="range" min="0" max="1" step="0.05" value="1"></label>
<label>Resize width<input id="vWidth" type="number" min="160" max="3840" placeholder="Original"></label>
<label>Bitrate kbps<input id="vBitrate" type="number" min="200" max="20000" value="8000"></label>
<label>Speed<select id="vSpeed"><option>0.5</option><option selected>1</option><option>1.5</option><option>2</option></select></label>
</div>
<div class="btn-row">
<button type="button" id="posterBtn" class="secondary">Poster frame</button>
<button type="button" id="vAudioBtn" class="secondary">Extract audio (WAV)</button>
</div>
<button type="button" id="videoExport" class="export-btn">Export video (WebM)</button>
<p class="small">Real-time re-encode with your browser codec (WebM). no fake MP4. Aspect ratio preserved.</p>
</div>
<div id="audioEd" hidden>
<div class="timeline" aria-hidden="true"><div class="timeline-fill" id="aTimelineFill"></div></div>
<label class="trim-bar">Trim start <output id="aStartOut">0.0s</output>
<input id="aTrimStart" type="range" min="0" max="100" step="0.1" value="0"></label>
<label class="trim-bar">Trim end <output id="aEndOut"></output>
<input id="aTrimEnd" type="range" min="0" max="100" step="0.1" value="100"></label>
<div class="grid2">
<label>Trim start (s)<input id="aStart" type="number" min="0" step="0.1" value="0"></label>
<label>Trim end (s)<input id="aEnd" type="number" min="0" step="0.1"></label>
<label>Gain<input id="aGain" type="range" min="0" max="2" step="0.05" value="1"></label>
<label>Fade in (s)<input id="aFadeIn" type="number" min="0" max="10" step="0.1" value="0"></label>
<label>Fade out (s)<input id="aFadeOut" type="number" min="0" max="10" step="0.1" value="0"></label>
<label>Speed<select id="aSpeed"><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label>
<label>Reverse<select id="aReverse"><option value="">No</option><option value="1">Yes</option></select></label>
<label>Normalize<select id="aNorm"><option value="">No</option><option value="1">Yes</option></select></label>
</div>
<button type="button" id="audioExport" class="export-btn">Export audio (WAV)</button>
<p class="small">WAV export only; no fake MP3 encoding is claimed.</p>
</div>
<p class="small" id="adjustEmpty">Open or capture media to adjust it here.</p>
</section>

<section class="insp-card" aria-label="Save">
<h2>Download or save</h2>
<div class="btn-row">
<button type="button" id="downloadBtn" disabled>Download result</button>
<button type="button" id="retakeBtn" class="secondary" disabled>Delete / retake</button>
</div>
<label>Listing title<input id="saveTitle" maxlength="80" placeholder="What the buyer sees"></label>
<div class="grid2">
<label>Price (USD)<input id="savePrice" type="number" min="0.01" max="100" step="0.01" value="5"></label>
<label>Retention<select id="saveDays"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select></label>
<label class="wide">Visibility<select id="saveVis"><option value="unlisted">Unlisted link</option><option value="listed">Listed in Marketplace</option></select></label>
</div>
<p id="saveQuote" class="status" role="status">Export a result up to 5 MiB to see the exact storage quote.</p>
<button type="button" id="saveBtn" class="export-btn" disabled>Save encrypted + create unlock link</button>
<p class="small">Encrypted in this tab before upload (AES-256-GCM chunks, filename included).
Ownerz escrows the wrapped key and releases it after verified payment: key escrow, not
end-to-end encryption against Ownerz. Deleted at expiry.</p>
<p id="saveResult" class="status" role="status"></p>
</section>
</aside>
</div>

<section aria-label="My edits" id="myEdits" class="my-edits">
<h2>My edits</h2>
<p class="small">Agent-prepared tasks and saved unlocks for your signed-in account on the
selected network, plus recent exports from this browser only (metadata only: no media, no thumbnails).
Need metadata removal without re-encoding? <a href="/?tool=clean_metadata#catalog">Clean Metadata</a>.</p>
<p id="myEditsStatus" class="status" role="status">Loading your edits...</p>
<h3>Agent-prepared tasks</h3>
<div id="myEditLinks" class="edit-strip"></div>
<h3>Saved unlocks</h3>
<div id="mySavedUnlocks" class="edit-strip"></div>
<h3>Recent on this device</h3>
<div id="myLocalRecent" class="edit-strip"></div>
<h3>Everyday tools</h3>
<div id="myEveryday"><p class="small">Loading everyday objects...</p></div>
<script>
(function(){
  var box=document.getElementById("myEveryday");if(!box)return;
  var recent=[];try{recent=JSON.parse(localStorage.getItem("ownerz-everyday-recent")||"[]")}catch(e){}
  var recentHtml=recent.length?("<p class=\\"small\\">Recent on this device: "+recent.slice(0,10).map(function(r){
    return '<a href="/everyday/'+String(r.tool).replace(/[^a-z0-9_]/g,"")+'">'+String(r.tool).replace(/[<>&"]/g,"")+"</a>"}).join(" · ")+"</p>"):"";
  fetch("/api/everyday-objects",{headers:{"x-ownerz-csrf":"1"}}).then(function(r){return r.ok?r.json():null}).then(function(d){
    if(!d){box.innerHTML=recentHtml+'<p class="small">Sign in to see stored short links, bio pages, polls, forms and booking pages.</p>';return}
    var items=d.items||[];
    box.innerHTML=recentHtml+(items.length?items.slice(0,20).map(function(i){
      return '<p class="small"><a href="'+i.url+'">'+i.kind+" /"+i.slug+'</a> · '+i.response_count+' responses · expires '+new Date(i.expires_at*1000).toLocaleString()+' · <a href="/expiring">extend</a></p>'}).join("")
      :'<p class="small">No stored everyday objects yet. <a href="/everyday/short_link">Create a short link</a></p>');
  }).catch(function(){box.innerHTML=recentHtml});
})();
</script>
<div class="row">
<button type="button" id="myEditsRefresh" class="secondary">Refresh my edits</button>
<button type="button" id="myEditsMore" class="secondary" hidden>Show more</button>
<button type="button" id="myLocalClear" class="secondary">Clear local recents</button>
</div>
</section>
</main>
<style>
.ms [hidden]{display:none!important}
.ms{max-width:1440px;width:100%;box-sizing:border-box;padding:18px}
.ms h1{font-size:clamp(20px,2.6vw,30px);margin:4px 0 6px}
.ms h2{font-family:Orbitron,Inter,sans-serif;font-size:14px;letter-spacing:.12em;text-transform:uppercase;margin:0 0 10px;color:#dbe6ff}
.ms h3{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#a9b6d9;margin:16px 0 6px}
.ms .small{font-size:13px}
.studio-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,460px);gap:18px;align-items:start;margin-bottom:14px}
.studio-title .small{max-width:72ch;margin:0}
.media-dropzone{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px dashed rgba(153,176,255,.65);border-radius:2px;background:linear-gradient(150deg,rgba(18,27,52,.75),rgba(5,8,18,.85));cursor:pointer}
.media-dropzone:hover,.media-dropzone:focus-visible{border-color:#99b0ff;outline:1px solid rgba(153,176,255,.8);outline-offset:2px}
.media-dropzone.dragging{border-style:solid;background:rgba(112,145,255,.2)}
.dz-icon{display:grid;place-items:center;width:38px;height:38px;flex:none;border:1px solid rgba(153,176,255,.6);border-radius:2px;color:#99b0ff;font-size:18px}
.dz-text{display:grid;gap:2px;min-width:0;flex:1}.dz-text strong{font-size:16px}
.dz-text small{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.08em;color:#a9b6d9}
.file-meta{margin:6px 0 0;overflow-wrap:anywhere}.file-meta.error{color:#ffb4b4}
.top-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.top-actions button{flex:1 1 auto;padding:10px 12px}
.studio-grid{display:grid;grid-template-columns:76px minmax(0,1fr) 330px;gap:14px;align-items:start}
.rail{display:grid;gap:8px;position:sticky;top:84px}
.rail-btn{display:grid;justify-items:center;gap:5px;padding:14px 4px;background:rgba(5,8,18,.72);color:#a9b6d9;border:1px solid rgba(112,145,255,.3);border-radius:2px;font-family:Inter,sans-serif;font-size:12px;letter-spacing:.06em;text-transform:none;cursor:pointer}
.rail-btn span{font-size:19px;color:#99b0ff;line-height:1}
.rail-btn:hover{border-color:rgba(153,176,255,.7);color:#eef3ff}
.rail-btn.is-active{background:linear-gradient(160deg,rgba(112,145,255,.32),rgba(18,27,52,.9));border-color:#99b0ff;color:#fff;box-shadow:inset 3px 0 0 #99b0ff}
.canvas-col{min-width:0}
.stage{position:relative;display:grid;place-items:center;min-height:420px;padding:18px;border:1px solid rgba(112,145,255,.32);border-radius:2px;background:radial-gradient(720px 420px at 78% 12%,rgba(112,145,255,.14),transparent 60%),linear-gradient(160deg,rgba(10,15,30,.92),rgba(2,4,10,.96));overflow:hidden}
.stage-status{position:absolute;top:10px;left:14px;right:14px;margin:0;font-size:13px;color:#a9b6d9;z-index:2}
.ms .stage video,.ms .stage canvas{display:block;width:auto;max-width:100%;height:auto;max-height:62vh;object-fit:contain;background:#02040a;border:1px solid rgba(153,176,255,.45);margin:26px auto 4px}
.ms #audioStage{width:min(880px,100%)}.ms #wave{width:100%;max-height:none}
.ms audio{display:block;width:100%;max-width:100%;margin:10px 0}
.filmstrip-wrap{margin-top:12px;border:1px solid rgba(112,145,255,.28);border-radius:2px;padding:10px 12px;background:rgba(5,8,18,.66)}
.strip-label{margin:0 0 8px;font-family:Orbitron,Inter,sans-serif;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#99b0ff}
.filmstrip{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin;scrollbar-color:rgba(153,176,255,.55) rgba(5,8,18,.8)}
.film-btn{flex:0 0 118px;display:grid;gap:6px;padding:6px;background:rgba(10,15,30,.85);border:1px solid rgba(112,145,255,.3);border-radius:2px;color:#dbe6ff;font-family:Inter,sans-serif;font-size:12px;letter-spacing:.04em;text-transform:none;cursor:pointer;text-align:center}
.film-btn img{width:100%;height:66px;object-fit:cover;border-radius:2px;background:#02040a}
.film-btn:hover{border-color:rgba(153,176,255,.75)}
.film-btn.is-selected{border-color:#99b0ff;background:rgba(112,145,255,.22);color:#fff;box-shadow:0 0 0 1px rgba(153,176,255,.6)}
.inspector{display:grid;gap:12px;min-width:0}
.insp-card{border:1px solid rgba(112,145,255,.32);border-radius:2px;padding:14px;background:linear-gradient(155deg,rgba(14,20,40,.82),rgba(4,6,14,.9));backdrop-filter:blur(14px);box-shadow:0 16px 42px rgba(0,0,0,.34)}
.insp-card:nth-child(2){margin-left:10px}.insp-card:nth-child(3){margin-left:20px}
.ms label{display:grid;gap:6px;font-size:13px;color:#a9b6d9;margin:0 0 10px}
.ms input,.ms select{width:100%;box-sizing:border-box}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}.grid2 .wide{grid-column:1/-1}
.btn-row{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.btn-row button{flex:1 1 44%;padding:11px 10px}
.export-btn{width:100%;padding:14px;margin-top:6px}
.timer{align-self:end;padding-bottom:12px;font-family:"IBM Plex Mono",monospace}
.ms.recording #recState{color:#ffb4b4;font-weight:700}
.sliders{grid-template-columns:1fr}
.sliders label{grid-template-columns:86px 1fr 44px;align-items:center;gap:10px;text-transform:capitalize}
.sliders output{font-family:"IBM Plex Mono",monospace;font-size:12px;color:#dbe6ff;text-align:right}
.ms input[type=range]{-webkit-appearance:none;appearance:none;height:26px;background:transparent;border:0;padding:0;cursor:pointer}
.ms input[type=range]::-webkit-slider-runnable-track{height:4px;background:linear-gradient(90deg,#99b0ff,rgba(112,145,255,.3));border-radius:2px}
.ms input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-6px;border-radius:2px;background:#dbe6ff;border:1px solid #99b0ff;box-shadow:0 0 10px rgba(153,176,255,.65)}
.ms input[type=range]::-moz-range-track{height:4px;background:rgba(112,145,255,.35);border-radius:2px}
.ms input[type=range]::-moz-range-progress{height:4px;background:#99b0ff;border-radius:2px}
.ms input[type=range]::-moz-range-thumb{width:15px;height:15px;border-radius:2px;background:#dbe6ff;border:1px solid #99b0ff}
.timeline{position:relative;height:34px;margin:4px 0 12px;border:1px solid rgba(112,145,255,.35);border-radius:2px;background:repeating-linear-gradient(90deg,rgba(112,145,255,.16) 0 1px,transparent 1px 44px),linear-gradient(180deg,rgba(18,27,52,.85),rgba(5,8,18,.9));overflow:hidden}
.timeline-fill{position:absolute;top:0;bottom:0;left:0;width:100%;background:linear-gradient(90deg,rgba(153,176,255,.42),rgba(112,145,255,.18));border-left:2px solid #99b0ff;border-right:2px solid #99b0ff;box-sizing:border-box}
.trim-bar{grid-template-columns:1fr auto;align-items:center}
.trim-bar input{grid-column:1/-1}
.trim-bar output{font-family:"IBM Plex Mono",monospace;color:#dbe6ff}
.my-edits{margin-top:18px;border-top:1px solid rgba(112,145,255,.25);padding-top:14px}
.edit-strip{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin}
.ms .editrow{flex:0 0 280px;display:grid;gap:8px;align-content:start;border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:12px;background:rgba(8,12,24,.8);overflow-wrap:anywhere}
.ms .pill{display:inline-block;border:1px solid rgba(153,176,255,.55);border-radius:2px;padding:2px 8px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin-left:8px}
.ms .row{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
#toolFocus,#editTask{border:1px solid rgba(153,176,255,.5);border-radius:2px;padding:14px;margin-bottom:14px;background:rgba(10,15,30,.8)}
@media(max-width:1080px){
.studio-grid{grid-template-columns:64px minmax(0,1fr)}
.inspector{grid-column:1/-1;grid-template-columns:repeat(auto-fit,minmax(290px,1fr))}
.insp-card:nth-child(2),.insp-card:nth-child(3){margin-left:0}
}
@media(max-width:720px){
.ms{padding:12px}
.studio-top{grid-template-columns:1fr}
.studio-grid{grid-template-columns:1fr}
.rail{grid-template-columns:repeat(3,1fr);position:static;order:2}
.canvas-col{order:1}
.inspector{order:3;grid-template-columns:1fr}
.stage{min-height:300px;padding:12px}
.ms .stage video,.ms .stage canvas{max-height:52vh}
.grid2{grid-template-columns:1fr 1fr}
.btn-row button{flex:1 1 46%}
.film-btn{flex-basis:104px}
}
</style>
<script src="/assets/media-studio.js?v=0.33.3"></script>`;
  return pageShell("Media Studio", "/media-studio", body);
}
